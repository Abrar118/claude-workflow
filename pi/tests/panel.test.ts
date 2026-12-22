import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { emptyState, planRow, renderPanel } from "../lib/panel.ts";
import type { PanelState } from "../lib/panel.ts";
import { painter } from "../lib/paint.ts";

const plain = { fg: (_: string, s: string) => s, bold: (s: string) => s };
const full = (): PanelState => ({
  ...emptyState(),
  plan: { title: "Add search", total: 3, done: 1, tasks: ["Read the routes", "Build the index", "Test it"], isFinished: false },
  cost: 1.234,
  turn: "1m2s · 7 tools",
  git: { hasUpstream: true, ahead: 1, behind: 0, staged: 2, unstaged: 1, untracked: 0, conflicts: 0 },
  files: [{ path: "src/日本語のとても長いファイル名です、本当にとても長い名前.ts", kind: "changed", added: 12, removed: 3 }, { path: "a.md", kind: "new", added: 0, removed: 0 }],
  touched: new Set(["a.md"]),
  cacheAt: 1000,
  cacheTtl: 300_000,
  agents: [{ id: "1/0", name: "scout", task: "find\nthe routes", status: "running", tokens: 12_000, startedAt: 0 }],
  checks: [{ label: "yarn test", isOk: false, summary: "3 passed, 1 failed", firstFailure: "test/a.ts" }],
});

test("every line is exactly as wide as asked, at any width", () => {
  for (const width of [24, 48, 90, 131, 170]) for (const l of renderPanel(full(), plain, width, 60, 61_000)) assert.equal(visibleWidth(l), width, l);
});

test("the panel starts at Tasks and shows each section that has something", () => {
  const lines = renderPanel(full(), plain, 60, 60, 61_000);
  assert.match(lines[1]!, /^● TASKS {2}1\/3 done/);
  const text = lines.join("\n");
  for (const s of ["✔ Read the routes", "◉ Build the index", "○ Test it", "SESSION  $1.23", "git   ━", "+2 ~1 ↑1", "cache ━", "4m", "scout 1m1s · 12k ctx", "find the routes", "✘ 3 passed, 1 failed", "✎ a.md"]) assert.ok(text.includes(s), s);
  const bare = renderPanel(emptyState(), plain, 170, 60, 0).join("\n");
  assert.doesNotMatch(bare, /SESSION|AGENTS|FILES|RUNNING|│/);
});

test("a wide screen puts tasks, session and files side by side", () => {
  assert.match(renderPanel(full(), plain, 170, 60, 61_000)[1]!, /TASKS.*│ ● SESSION.*│ ● FILES/);
  assert.match(renderPanel(full(), plain, 100, 60, 61_000)[1]!, /TASKS.*│ ● SESSION[^│]*$/);
});

test("a short screen says how much is cut and keeps the current task; the row goes when the plan ends", () => {
  const long = { ...full(), plan: { ...full().plan!, tasks: Array.from({ length: 20 }, (_, i) => `task ${i}`), total: 20, done: 12 } };
  const cut = renderPanel(long, plain, 170, 8, 61_000);
  assert.ok(cut.length <= 9);
  assert.match(cut.join("\n"), /◉ task 12/);
  assert.match(renderPanel(full(), plain, 60, 8, 61_000).at(-1)!, /more lines/);
  assert.match(planRow(full().plan, plain, 60)[0]!, /1\/3 Build the index/);
  assert.deepEqual(planRow({ ...full().plan!, isFinished: true }, plain, 60), []);
});

test("colors are the mods' own, and fall back to 256 where the terminal has no more", () => {
  const paint = (mode: "truecolor" | "256color") => painter({ getColorMode: () => mode, bold: (s) => s }).fg("clay", "x");
  assert.equal(paint("truecolor"), "\x1b[38;2;255;120;0mx\x1b[39m");
  assert.match(paint("256color"), /^\x1b\[38;5;\d+mx/);
});
