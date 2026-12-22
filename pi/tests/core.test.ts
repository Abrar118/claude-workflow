import assert from "node:assert/strict";
import { test } from "node:test";
import { baseName, cacheFact, cells, gitFact, layOut, mergePlan, parseStatus, readCheck, readLimits, statusSegments, withCounts } from "../lib/core.ts";

const STATUS = [
  "# branch.oid abc",
  "# branch.head X-1",
  "# branch.upstream origin/X-1",
  "# branch.ab +2 -1",
  "1 M. N... 100644 100644 100644 a b src/a file.ts",
  "1 MM N... 100644 100644 100644 a b src/b.ts",
  "2 R. N... 100644 100644 100644 a b R100 src/new.ts",
  "src/old.ts",
  "u UU N... 1 2 3 4 a b c src/c.ts",
  "? docs/ünï.md",
  "",
].join("\0");

test("git status and line counts, with spaces, renames and other alphabets", () => {
  const { git, files } = parseStatus(STATUS);
  assert.deepEqual(git, { hasUpstream: true, ahead: 2, behind: 1, staged: 3, unstaged: 1, untracked: 1, conflicts: 1 });
  assert.deepEqual(files.map((f) => f.path), ["src/a file.ts", "src/b.ts", "src/new.ts", "src/c.ts", "docs/ünï.md"]);
  const counted = withCounts(files, "3\t1\tsrc/a file.ts\0" + "5\t0\t\0src/old.ts\0src/new.ts\0" + "-\t-\timg.png\0");
  assert.deepEqual(counted.slice(0, 3).map((f) => [f.added, f.removed]), [[3, 1], [0, 0], [5, 0]]);
  assert.equal(gitFact(git).words.map((w) => w.text).join(" "), "!1 +3 ~1 ?1 ↑2 ↓1");
  assert.equal(gitFact(parseStatus("# branch.head main\0").git).words.map((w) => w.text).join(" "), "clean not pushed");
});

test("bars fill their width and keep small parts visible", () => {
  assert.deepEqual(cells([5, 1, 0], 12), [10, 2, 0]);
  assert.deepEqual(cells([200, 1], 10), [9, 1]);
  assert.deepEqual(cells([0, 0], 10), [0, 0]);
  assert.equal(cacheFact(1000, 300_000, 1000 + 120_000)!.words[0]!.text, "3m");
  assert.equal(cacheFact(1000, 300_000, 900_000)!.words[0]!.text, "cold");
  assert.equal(cacheFact(1000, 0, 2000), null);
});

test("a plan updates in place; a new title starts over", () => {
  let p = mergePlan(null, { title: "Ship", tasks: ["a", "b", "c"], done: 0 });
  assert.equal(p.total, 3);
  p = mergePlan(p, { done: 2 });
  assert.deepEqual([p.done, p.tasks.length], [2, 3]);
  assert.equal(mergePlan(p, { done: 9 }).done, 3);
  assert.deepEqual(mergePlan(p, { title: "Next", total: 5 }), { title: "Next", total: 5, done: 0, tasks: [], isFinished: false });
  const over = mergePlan(p, { finished: true });
  assert.deepEqual([over.done, over.isFinished], [3, true]);
  assert.equal(mergePlan(over, { done: 1 }).tasks.length, 0);
});

test("test runs are read, Windows line ends and colours included", () => {
  assert.deepEqual(readCheck("cd x && yarn -s test:e2e test/a.ts", " Test Files  12 passed (12)\r\n      Tests  348 passed (348)\r\n", false), { label: "yarn -s test:e2e test/a.ts", isOk: true, summary: "348 passed", firstFailure: "" });
  assert.deepEqual(readCheck("pytest -q", "\x1b[31mFAILED tests/a.py::test_x\x1b[0m\n1 failed, 4 passed", true), { label: "pytest -q", isOk: false, summary: "4 passed, 1 failed", firstFailure: "tests/a.py::test_x" });
  assert.equal(readCheck("node --test", "# pass 7\n# fail 0\n", false)!.summary, "7 passed");
  assert.equal(readCheck("npm run build", "", true)!.summary, "failed");
  assert.equal(readCheck("git status", "", false), null);
  assert.equal(readCheck("rg pytest docs", "", false), null);
});

test("the status line reads like the Claude Code one and wraps by whole segments", () => {
  const limits = readLimits({ "anthropic-ratelimit-unified-5h-utilization": "0.17", "anthropic-ratelimit-unified-5h-reset": "7260", "anthropic-ratelimit-unified-7d-utilization": "0.4" });
  const text = statusSegments({ model: "Opus 5.6 (latest)", effort: "high", place: "app", branch: "main", context: 57.4, limits, now: 0 }).map((s) => s.map((w) => w.text).join(""));
  assert.deepEqual(text, ["Opus 5.6 high", "app (main)", "█████░░░░░ 57%", "5h:17% reset:2h 1m", "wk:40%"]);
  assert.equal(readLimits({ "content-type": "x" }), null);
  assert.deepEqual(statusSegments({ place: "app", now: 0 }).length, 1);
  assert.deepEqual(layOut([10, 10, 10], 3, 24), [[0, 1], [2]]);
  assert.deepEqual(layOut([50], 3, 24), [[0]]);
  assert.deepEqual([baseName("C:\\Users\\me\\app"), baseName("/home/me/app/"), baseName("/")], ["app", "app", "/"]);
});
