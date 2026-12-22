import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL("..", import.meta.url));
execFileSync(process.execPath, [join(here, "install.mjs"), "--build"]);

const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true, maxRetries: 5 })));

const repo = (files, branch = "feature-x") => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "agy-hooks-")));
  made.push(dir);
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { stdio: ["ignore", "pipe", "ignore"] });
  git("init", "-q", "-b", branch);
  const write = (path, text) => (mkdirSync(dirname(join(dir, path)), { recursive: true }), writeFileSync(join(dir, path), text));
  for (const [path, text] of Object.entries(files)) write(path, text);
  git("add", "-A");
  git("commit", "-qm", "init");
  return { dir, git, write, artifacts: join(dir, ".git", "artifacts") };
};

// The commands come from hooks.json and run in the plugin folder, as agy runs them.
const hook = (r, name, event, extra = {}) => {
  const input = { hookEventName: event, conversationId: "c1", rootConversationId: "c1", cwd: r.dir, artifactDirectoryPath: r.artifacts, lastUserInput: "go on", ...extra };
  const p = spawnSync("node", ["./run.mjs", name], { cwd: join(here, "dist"), input: JSON.stringify(input), encoding: "utf8" });
  assert.equal(p.stderr, "");
  return JSON.parse(p.stdout);
};
const sh = (CommandLine) => ({ toolCall: { name: "run_command", args: { CommandLine } } });
const edit = (r, path) => ({ toolCall: { name: "edit_file", args: { Path: join(r.dir, path) } } });

test("safety-guard blocks until the user, not the agent, allows exactly that", () => {
  const r = repo({ "a.txt": "a" }, "main");
  const guard = (command, extra) => hook(r, "safety-guard", "PreToolUse", { ...sh(command), ...extra });
  assert.equal(guard("git status").decision, "allow");
  const blocked = guard("git push");
  assert.equal(blocked.decision, "deny");
  assert.match(blocked.reason, /"allow push to main"/);
  assert.equal(guard("git push", { lastUserInput: "Allow push to main please" }).decision, "allow");
  assert.equal(guard("git push --force", { lastUserInput: "allow push to main" }).decision, "deny");
  assert.equal(guard("git push", { lastUserInput: "allow push to main", rootConversationId: "parent" }).decision, "deny");
  assert.match(guard("rm -rf src").reason, /"allow recursive delete"/);
});

test("safety-guard covers .env files and PR merges through MCP", () => {
  const r = repo({ "a.txt": "a" });
  const guard = (toolCall, lastUserInput = "x") => hook(r, "safety-guard", "PreToolUse", { toolCall, lastUserInput });
  assert.equal(guard({ name: "write_file", args: { Path: join(r.dir, ".env.local") } }).decision, "deny");
  assert.equal(guard({ name: "write_file", args: { Path: join(r.dir, ".env.local") } }, "allow env edit").decision, "allow");
  assert.equal(guard({ name: "write_file", args: { Path: join(r.dir, ".env.example") } }).decision, "allow");
  assert.equal(guard({ name: "call_mcp_tool", args: { ServerName: "github", ToolName: "merge_pull_request", Arguments: { owner: "o", repo: "r", pullNumber: 1 } } }).decision, "deny");
  assert.equal(guard({ name: "call_mcp_tool", args: { ServerName: "github", ToolName: "list_issues", Arguments: {} } }).decision, "allow");
});

test("safety-guard blocks when it cannot read what it was sent", () => {
  const p = spawnSync("node", ["./run.mjs", "safety-guard"], { cwd: join(here, "dist"), input: "not json", encoding: "utf8" });
  assert.equal(JSON.parse(p.stdout).decision, "deny");
});

test("push-preflight blocks a push whose checks fail, and only a push", () => {
  const pkg = (code) => JSON.stringify({ name: "x", scripts: { typecheck: `node -e "console.log('TS2322 boom');process.exit(${code})"` } });
  const r = repo({ "package.json": pkg(1), "node_modules/.keep": "" });
  const push = (command) => hook(r, "push-preflight", "PreToolUse", sh(command));
  assert.equal(push("git status").decision, "allow");
  assert.match(push("git push -u origin feature-x").reason, /typecheck[^]*TS2322 boom/);
  r.write("package.json", pkg(0));
  assert.equal(push("git push -u origin feature-x").decision, "allow");
});

test("format-on-edit runs the project's Prettier and tells the agent", () => {
  const prettier = "const fs=require('fs');const f=process.argv.at(-1);fs.writeFileSync(f,'formatted\\n');console.log(f)";
  const r = repo({
    "package.json": "{}",
    "src/a.ts": "ugly",
    "node_modules/prettier/package.json": '{"bin":"./bin.cjs"}',
    "node_modules/prettier/bin.cjs": prettier,
    "node_modules/.bin/prettier": `#!/usr/bin/env node\n${prettier}`,
  });
  if (process.platform !== "win32") execFileSync("chmod", ["+x", join(r.dir, "node_modules/.bin/prettier")]);
  const out = hook(r, "format-on-edit", "PostToolUse", { ...edit(r, "src/a.ts"), result: "Made 1 replacement.", error: "" });
  assert.match(out.overwriteResult, /^Made 1 replacement\.\n\nformat-on-edit: Prettier reformatted/);
  assert.equal(readFileSync(join(r.dir, "src/a.ts"), "utf8"), "formatted\n");
  assert.deepEqual(hook(r, "format-on-edit", "PostToolUse", { ...edit(r, "src/a.bin"), result: "ok" }), {});
});

test("done-check asks once for what was not verified, and not when it was", () => {
  const r = repo({
    "package.json": '{"dependencies":{"@nestjs/core":"11"}}',
    "src/modules/users/users.controller.ts": '@Controller("users")\nexport class UsersController {}\n',
    "test/users/users.e2e-spec.ts": 'get("/api/v1/users")',
  });
  const transcript = join(r.dir, ".git", "t.jsonl");
  writeFileSync(transcript, '{"type":"PLANNER_RESPONSE","content":"The endpoint is done."}\n');
  const done = (event, extra) => hook(r, "done-check", event, extra);
  const stop = (extra = {}) => done("Stop", { terminationReason: "NO_TOOL_CALL", continuationActive: false, fullyIdle: true, transcriptPath: transcript, ...extra });
  const change = (n) => {
    r.write("src/modules/users/users.controller.ts", `@Controller("users")\nexport class UsersController { a = ${n} }\n`);
    done("PostToolUse", { ...edit(r, "src/modules/users/users.controller.ts"), result: "ok" });
  };
  done("SessionStart");
  assert.deepEqual(stop(), {});
  change(1);
  assert.deepEqual(stop({ fullyIdle: false }), {});
  const asked = stop();
  assert.equal(asked.decision, "continue");
  assert.match(asked.reason, /test\/users\/users\.e2e-spec\.ts[^]*endpoint[^]*Swagger/);
  assert.deepEqual(stop(), {});
  change(2);
  assert.match(done("PreToolUse", sh("gh pr create --fill")).reason, /done-check: not opened yet/);
  assert.equal(done("PreToolUse", sh("gh pr create --fill")).decision, "allow");
  change(3);
  const ran = (command, result) => done("PostToolUse", { ...sh(command), result });
  ran("yarn test:e2e test/users", "Command exited with code 1.\n\nCommand output:\n Tests  1 failed | 2 passed (3)\r\n");
  ran("curl localhost:3000/api/v1/users", "Command exited with code 0.");
  ran("curl localhost:3000/api-docs-json", "Command exited with code 0.");
  assert.match(stop().reason, /had failures/);
  change(4);
  ran("yarn test:e2e test/users", "Command exited with code 0.\n\nCommand output:\n Tests  3 passed (3)\r\n");
  ran("curl localhost:3000/api/v1/users", "Command exited with code 0.");
  ran("curl localhost:3000/api-docs-json", "Command exited with code 0.");
  assert.deepEqual(stop(), {});
});

test("the status line shows repo, branch, context and the quota of the model in use", () => {
  const r = repo({ "sub/a.txt": "a" });
  const draw = (extra, env = {}) => spawnSync("node", [join(here, "statusline.mjs")], { input: JSON.stringify({ workspace: { current_dir: join(r.dir, "sub") }, ...extra }), encoding: "utf8", env: { ...process.env, COLORTERM: "", WT_SESSION: "", ...env } }).stdout;
  const plain = (s) => s.replace(/\x1b\[[\d;]*m/g, "");
  const quota = { "gemini-5h": { remaining_fraction: 0.83, reset_in_seconds: 6428 }, "gemini-weekly": { remaining_fraction: 0.6 }, "3p-5h": { remaining_fraction: 0.1 } };
  const name = r.dir.split(/[\\/]/).at(-1);
  assert.equal(plain(draw({ model: { id: "Gemini Helium (Low)" }, context_window: { used_percentage: 57.4 }, quota })), `${name} (feature-x) | █████░░░░░ 57% | 5h:17% reset:1h 47m | wk:40%`);
  assert.equal(plain(draw({ model: { id: "Claude Opus 5.5" }, quota })), `${name} (feature-x) | 5h:90%`);
  assert.equal(plain(draw({})), `${name} (feature-x)`);
  assert.match(draw({}, { COLORTERM: "truecolor" }), /38;2;98;160;234m/);
});
