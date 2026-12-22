// Builds the plugin from the repo's own mods and skills, then installs it: `node antigravity/install.mjs [--build]`.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = join(here, "..");
const dist = join(here, "dist");
const MODS = ["safety-guard", "push-preflight", "format-on-edit", "done-check"];

if (!stripTypeScriptTypes) {
  console.error("Needs Node 22.13 or newer.");
  process.exit(1);
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "mods"), { recursive: true });
for (const f of ["plugin.json", "hooks.json", "run.mjs", "claude-code.mjs"]) cpSync(join(here, f), join(dist, f));
for (const name of MODS) {
  const js = stripTypeScriptTypes(readFileSync(join(repo, "mods", name, "hooks", "register.ts"), "utf8"));
  writeFileSync(join(dist, "mods", `${name}.mjs`), js.replace(/from 'claude-code'/g, "from '../claude-code.mjs'"));
}
for (const plugin of readdirSync(join(repo, "plugins"))) cpSync(join(repo, "plugins", plugin, "skills"), join(dist, "skills"), { recursive: true });

if (process.argv.includes("--build")) {
  console.log(`Built ${dist}`);
  process.exit(0);
}

const r = spawnSync("agy", ["plugin", "install", dist], { stdio: "inherit" });
if (r.status !== 0) {
  console.error(r.error ? "Could not start agy. Is the Antigravity CLI installed and on your PATH?" : "agy could not install the plugin.");
  process.exit(1);
}
const cli = join(homedir(), ".gemini", "antigravity-cli");
mkdirSync(cli, { recursive: true });
const line = join(cli, "statusline.mjs");
cpSync(join(here, "statusline.mjs"), line);
const setting = { statusLine: { type: "command", command: `node "${line.replaceAll("\\", "/")}"`, stack_with_default: true } };
console.log(`\nFor the status line, add this to ${join(cli, "settings.json")}:\n${JSON.stringify(setting, null, 2).split("\n").slice(1, -1).join("\n")}`);
