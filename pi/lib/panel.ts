import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { cacheFact, cells, duration, gitFact } from "./core.ts";
import type { Check, Fact, FileChange, Git, Part, Plan, Tone } from "./core.ts";
import type { Paint } from "./paint.ts";

export type Agent = { id: string; name: string; task: string; status: "running" | "done" | "failed"; model?: string; tokens: number; startedAt: number; endedAt?: number };
export type Call = { id: string; label: string; startedAt: number };
export type PanelState = {
  plan: Plan | null;
  cost: number;
  turn: string;
  git: Git | null;
  files: FileChange[];
  /** Files the agent itself wrote or edited, relative to the repo. */
  touched: Set<string>;
  cacheAt: number;
  cacheTtl: number;
  calls: Call[];
  agents: Agent[];
  checks: Check[];
};

export const emptyState = (): PanelState => ({ plan: null, cost: 0, turn: "", git: null, files: [], touched: new Set(), cacheAt: 0, cacheTtl: 0, calls: [], agents: [], checks: [] });

export const drawBar = (t: Paint, parts: readonly Part[], width: number): string =>
  cells(parts.map((p) => p.n), width)
    .map((n, i) => (n ? t.fg(parts[i]!.tone, (parts[i]!.tone === "line" ? "─" : "━").repeat(n)) : ""))
    .join("");

const planParts = (p: Plan): Part[] => [{ n: p.done, tone: p.done >= p.total ? "ok" : "clay" }, { n: p.total - p.done, tone: "line" }];

/** The one-row plan shown above the editor while the panel is closed; none once it is finished. */
export const planRow = (p: Plan | null, t: Paint, width: number): string[] => {
  if (!p || p.isFinished || p.total === 0) return [];
  const current = p.tasks[p.done] ?? p.title;
  return [truncateToWidth(`${drawBar(t, planParts(p), Math.min(16, Math.max(4, width - 20)))} ${t.fg("clay", `${p.done}/${p.total}`)} ${current}`, width)];
};

const BAR = 16;
const AGENT_TONE = { running: "clay", done: "ok", failed: "bad" } as const;
const AGENT_MARK = { running: "●", done: "✓", failed: "✗" } as const;
const FILE_MARK = { changed: "•", new: "+", deleted: "−", conflict: "!" } as const;
const FILE_TONE = { changed: "info", new: "ok", deleted: "bad", conflict: "bad" } as const;

/** Columns the panel splits into: tasks, then the session and what runs, then files. */
const columnsFor = (width: number): number => (width >= 132 ? 3 : width >= 88 ? 2 : 1);

const fit = (text: string, width: number): string => {
  const cut = truncateToWidth(text, width);
  return cut + " ".repeat(Math.max(0, width - visibleWidth(cut)));
};

const clip = (lines: string[], rows: number, t: Paint): string[] =>
  lines.length > rows ? [...lines.slice(0, rows - 1), t.fg("muted", `  … ${lines.length - rows + 1} more lines`)] : lines;

/** The panel above the prompt, `width` columns wide and at most `rows` high; sections with nothing in them are left out. */
export const renderPanel = (s: PanelState, t: Paint, width: number, rows: number, now: number): string[] => {
  const head = (title: string, sub: string, tone: Tone) => `${t.fg(tone, t.bold(`● ${title}`))}  ${t.fg("muted", sub)}`;

  const tasks = (): string[] => {
    const p = s.plan;
    if (!p?.total) return [head("TASKS", "no task list", "clay")];
    const out = [head("TASKS", `${p.done}/${p.total} done`, "clay"), `  ${drawBar(t, planParts(p), BAR)} ${t.fg("muted", `${Math.round((p.done / p.total) * 100)}%`)}`];
    // Long plans keep the current task in view.
    const room = Math.max(3, rows - 4);
    const from = p.tasks.length > room ? Math.min(Math.max(0, p.done - 1), p.tasks.length - room) : 0;
    if (from) out.push(t.fg("muted", `  … ${from} done`));
    p.tasks.slice(from, from + room).forEach((task, k) => {
      const i = from + k;
      out.push(i < p.done ? `  ${t.fg("ok", "✔")} ${t.fg("muted", task)}` : i === p.done && !p.isFinished ? `  ${t.fg("clay", `◉ ${t.bold(task)}`)}` : `  ${t.fg("muted", "○")} ${task}`);
    });
    if (p.tasks.length > from + room) out.push(t.fg("muted", `  … ${p.tasks.length - from - room} more`));
    return out;
  };

  const session = (): string[] => {
    const cache = cacheFact(s.cacheAt, s.cacheTtl, now);
    if (!s.git && !cache && !s.turn && !s.cost) return [];
    const row = (f: Fact) => `  ${t.fg("muted", f.label.padEnd(6))}${drawBar(t, f.parts, BAR)}${f.words.map((w) => ` ${t.fg(w.tone, w.text)}`).join("")}`;
    return [
      head("SESSION", s.cost ? `$${s.cost.toFixed(2)}` : "", "ok"),
      ...(s.git ? [row(gitFact(s.git))] : []),
      ...(cache ? [row(cache)] : []),
      ...(s.turn ? [`  ${t.fg("muted", `${"turn".padEnd(6)}${s.turn}`)}`] : []),
    ];
  };

  const running = (): string[] =>
    s.calls.length ? [head("RUNNING", String(s.calls.length), "info"), ...s.calls.slice(0, 4).map((c) => `  ${t.fg("clay", "●")} ${t.fg("muted", duration(now - c.startedAt))} ${c.label}`)] : [];

  const agents = (): string[] => {
    if (!s.agents.length) return [];
    const live = s.agents.filter((a) => a.status === "running");
    const ended = s.agents.filter((a) => a.status !== "running").slice(-4).reverse();
    return [
      head("AGENTS", `${live.length} running`, "heather"),
      ...[...live, ...ended].flatMap((a) => [
        `  ${t.fg(AGENT_TONE[a.status], AGENT_MARK[a.status])} ${t.bold(a.name)} ${t.fg("muted", [duration((a.endedAt ?? now) - a.startedAt), a.model, a.tokens ? `${Math.round(a.tokens / 1000)}k ctx` : ""].filter(Boolean).join(" · "))}`,
        `    ${t.fg("muted", a.task.replace(/\s+/g, " "))}`,
      ]),
    ];
  };

  const checks = (): string[] =>
    s.checks.length
      ? [
          head("TESTS & BUILDS", String(s.checks.length), s.checks[0]!.isOk ? "ok" : "bad"),
          ...s.checks.flatMap((c) => [`  ${t.fg(c.isOk ? "ok" : "bad", `${c.isOk ? "✔" : "✘"} ${c.summary}`)} ${t.fg("muted", c.label)}`, ...(c.firstFailure ? [`    ${t.fg("bad", c.firstFailure)}`] : [])]),
        ]
      : [];

  const files = (): string[] => {
    if (!s.files.length) return [];
    const byFolder = new Map<string, FileChange[]>();
    for (const f of s.files) {
      const folder = f.path.slice(0, f.path.lastIndexOf("/") + 1);
      byFolder.set(folder, [...(byFolder.get(folder) ?? []), f]);
    }
    return [
      head("FILES", `${s.files.length} changed`, "info"),
      ...[...byFolder].sort(([a], [b]) => a.localeCompare(b)).flatMap(([folder, list]) => [
        ...(folder ? [`  ${t.fg("muted", folder)}`] : []),
        ...list.map((f) => {
          const counts = `${f.added ? t.fg("ok", ` +${f.added}`) : ""}${f.removed ? t.fg("bad", ` −${f.removed}`) : ""}`;
          return `${folder ? "    " : "  "}${t.fg(FILE_TONE[f.kind], s.touched.has(f.path) ? "✎" : FILE_MARK[f.kind])} ${f.path.slice(folder.length)}${counts}`;
        }),
      ]),
    ];
  };

  const filled = [tasks(), [...session(), ...running(), ...agents(), ...checks()], files()].filter((c) => c.length);
  const n = Math.min(columnsFor(width), filled.length);
  // Fewer columns than groups: the last ones share a column.
  const groups = [...filled.slice(0, n - 1), filled.slice(n - 1).flat()].map((g) => clip(g, rows, t));
  const gap = ` ${t.fg("line", "│")} `;
  const inner = Math.floor((width - 3 * (n - 1)) / n);
  const widths = groups.map((_, i) => (i === n - 1 ? width - (inner + 3) * (n - 1) : inner));
  const height = Math.max(...groups.map((g) => g.length));
  return [t.fg("line", "─".repeat(width)), ...Array.from({ length: height }, (_, y) => groups.map((g, i) => fit(g[y] ?? "", widths[i]!)).join(gap))];
};
