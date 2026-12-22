// Runs one Claude Code mod as an Antigravity CLI hook: `node run.mjs <mod>`, the hook's JSON on stdin, its answer on stdout.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const GUARD = "safety-guard";
const mod = process.argv[2];

const reply = (answer) => {
  process.stdout.write(JSON.stringify(answer), () => process.exit(0));
  return new Promise(() => {});
};

const run = (argv, { cwd, timeoutMs } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), { cwd, timeout: timeoutMs, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const out = { stdout: "", stderr: "" };
    for (const name of ["stdout", "stderr"]) child[name].setEncoding("utf8").on("data", (d) => (out[name] += d));
    child.on("error", reject).on("close", (code) => resolve({ exitCode: code ?? 1, ...out }));
  });

/** agy's tool call as the Claude Code event the mods read. */
const toEvent = ({ name, args = {} }) => {
  if (name === "run_command") return { tool: process.platform === "win32" ? "PowerShell" : "Bash", command: args.CommandLine ?? "" };
  if (name === "edit_file" || name === "write_file") return { tool: name === "edit_file" ? "Edit" : "Write", file_path: args.Path ?? "" };
  if (name === "call_mcp_tool") return { ...args.Arguments, tool: `mcp__${args.ServerName}__${args.ToolName}` };
  return { ...args, tool: name };
};

const lastReply = (path) => {
  const lines = existsSync(path ?? "") ? readFileSync(path, "utf8").trim().split("\n") : [];
  for (const line of lines.reverse()) {
    try {
      const step = JSON.parse(line);
      if (step.type === "PLANNER_RESPONSE") return step.content ?? "";
    } catch {}
  }
  return "";
};

/** What a person types to let a guarded action through, from the question the mod asks. */
export const allowPhrase = (question) => {
  const what = /to run a (.+?)(?: \(.*?\))?: /s.exec(question)?.[1] ?? (/to merge pull request/.test(question) ? "PR merge" : "env edit");
  return `allow ${what}`;
};

const matches = (matcher, e) => !matcher?.tool || (matcher.tool instanceof RegExp ? matcher.tool.test(e.tool) : [matcher.tool].flat().includes(e.tool));

const main = async () => {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const asked = [];
  const $ = {
    stateFile: join(input.artifactDirectoryPath || join(tmpdir(), "claude-workflow", input.conversationId ?? "none"), "scratch", "claude-workflow.json"),
    process: { run },
    fs: { read: async (p) => readFileSync(p, "utf8"), exists: async (p) => existsSync(p) },
    env: { get: async (name) => process.env[name] },
    session: { cwd: async () => input.cwd },
    // A hook cannot open a question, so it is collected here and settled by what the person last typed.
    ui: { ask: async (question) => (asked.push(question), "Allow"), toast() {}, status() {} },
  };

  const hooks = [];
  const { register } = await import(new URL(`./mods/${mod}.mjs`, import.meta.url));
  register((event, a, b) => {
    const hook = { event, matcher: b ? a : null, run: b ?? a };
    hooks.push(hook);
    return { catch: (handler) => (hook.onError = handler) };
  }, {});

  const emit = (event, e, last) => {
    const chain = hooks.filter((h) => h.event === event && matches(h.matcher, e));
    const step = (i) => async (ev) => {
      const hook = chain[i];
      if (!hook) return last(ev);
      const inner = step(i + 1);
      const next = Object.assign((x) => ((next.called = true), inner(x)), { called: false });
      try {
        return await hook.run($, ev, next);
      } catch (error) {
        if (!hook.onError) throw error;
        return hook.onError($, ev, next);
      }
    };
    return step(0)(e);
  };

  await emit("session.start", {}, async () => ({}));

  if (input.hookEventName === "PreToolUse") {
    // Reaching the tool is a yes; what a mod does after it belongs to PostToolUse.
    const result = await new Promise((resolve, reject) => {
      emit("tool.call", toEvent(input.toolCall), () => (resolve({}), new Promise(() => {}))).then(resolve, reject);
    });
    if (result.deny !== undefined) return reply({ decision: "deny", reason: result.deny });
    // A subagent's "user" is the agent that started it, so only the main conversation can carry a yes.
    const isMain = !input.rootConversationId || input.rootConversationId === input.conversationId;
    const said = isMain ? (input.lastUserInput ?? "").trim().toLowerCase() : "";
    const open = asked.find((q) => !said.startsWith(allowPhrase(q).toLowerCase()));
    if (open) {
      const phrase = allowPhrase(open);
      return reply({
        decision: "deny",
        reason: `safety-guard: blocked, this needs the user's OK (${phrase.slice(6)}). Do not try another way around it. Tell the user what you want to run and why, and that replying "${phrase}" lets it through; then run it again.`,
      });
    }
    return reply({ decision: "allow" });
  }

  if (input.hookEventName === "PostToolUse") {
    const text = input.result ?? "";
    const isError = !!input.error || /^Command exited with code (?!0\b)/m.test(text);
    const result = await emit("tool.call", toEvent(input.toolCall), async () => ({ text, isError }));
    return reply(result.context?.length ? { overwriteResult: [text, ...result.context].join("\n\n") } : {});
  }

  if (input.hookEventName === "Stop" && input.terminationReason === "NO_TOOL_CALL") {
    const e = { stop_hook_active: input.continuationActive === true, last_assistant_message: lastReply(input.transcriptPath), background_tasks: input.fullyIdle === false ? [{}] : [] };
    const result = await emit("classic.Stop", e, async () => ({}));
    return reply(result.block === undefined ? {} : { decision: "continue", reason: result.block });
  }
  return reply({});
};

if (mod) {
  await main().catch((error) => {
    process.stderr.write(`${mod}: ${error?.stack ?? error}\n`);
    // agy lets a call through when its hook fails; the guard must not.
    return reply(mod === GUARD ? { decision: "deny", reason: "safety-guard: its check failed, so this was blocked. Ask the user to run it." } : {});
  });
}
