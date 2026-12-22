// Antigravity CLI status line: repo (branch) | context | 5h | week. agy draws the model on its own line above.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

let s = {};
try {
  s = JSON.parse(readFileSync(0, "utf8"));
} catch {}

const has24Bit = /truecolor|24bit/i.test(process.env.COLORTERM ?? "") || !!process.env.WT_SESSION;
const COLORS = { blue: ["98;160;234", 34], purple: ["220;138;221", 35], green: ["87;227;137", 32], cyan: ["91;200;175", 36], amber: ["255;163;72", 33], red: ["246;97;81", 31], muted: ["154;153;150", 90] };
const c = (color, text) => `\x1b[${has24Bit ? `38;2;${COLORS[color][0]}` : COLORS[color][1]}m${text}\x1b[0m`;
const severity = (used, calm) => (used >= 80 ? "red" : used >= 50 ? "amber" : calm);
const percent = (n) => Math.max(0, Math.min(100, Math.round(n)));

const dir = s.workspace?.current_dir || s.cwd || process.cwd();
const git = (...args) => {
  try {
    return execFileSync("git", ["--no-optional-locks", "-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000, windowsHide: true }).trim();
  } catch {
    return "";
  }
};
const top = git("rev-parse", "--show-toplevel") || dir;
const branch = git("symbolic-ref", "--short", "HEAD") || git("rev-parse", "--short", "HEAD");
const parts = [c("blue", top.split(/[\\/]/).filter(Boolean).at(-1) ?? top) + (branch ? ` ${c("purple", `(${branch})`)}` : "")];

const used = s.context_window?.used_percentage;
if (typeof used === "number") {
  const u = percent(used);
  const n = Math.floor(u / 10);
  parts.push(c(severity(u, "green"), `${"█".repeat(n)}${"░".repeat(10 - n)} ${u}%`));
}

// Gemini models draw on one quota, every other model on another.
const model = `${s.model?.id ?? ""} ${s.model?.display_name ?? ""}`.toLowerCase();
const quota = s.quota ?? {};
const isGemini = model.includes("gemini");
const five = quota[isGemini ? "gemini-5h" : "3p-5h"];
const week = isGemini ? ((model.includes("argon") && quota["gemini-argon-wtu-weekly"]) || quota["gemini-weekly"]) : quota["3p-weekly"];
const usedOf = (q) => (typeof q?.remaining_fraction === "number" ? percent((1 - q.remaining_fraction) * 100) : null);
if (usedOf(five) !== null) {
  const left = five.reset_in_seconds;
  parts.push(c(severity(usedOf(five), "cyan"), `5h:${usedOf(five)}%${left > 0 ? ` reset:${Math.floor(left / 3600)}h ${Math.floor((left % 3600) / 60)}m` : ""}`));
}
if (usedOf(week) !== null) parts.push(c(severity(usedOf(week), "cyan"), `wk:${usedOf(week)}%`));

process.stdout.write(parts.join(c("muted", " | ")));
