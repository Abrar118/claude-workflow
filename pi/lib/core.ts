// Pure helpers shared by the status line and the panel: no Pi imports, so the tests run on plain Node.

export type Tone = "clay" | "ok" | "warn" | "bad" | "info" | "heather" | "muted" | "line" | "blue" | "green" | "cyan";
export type Part = { n: number; tone: Tone };
export type Word = { text: string; tone: Tone };
/** A row of the Session section: a bar cut into parts, then the few words that go with it. */
export type Fact = { label: string; parts: Part[]; words: Word[] };

export type Git = { hasUpstream: boolean; ahead: number; behind: number; staged: number; unstaged: number; untracked: number; conflicts: number };
export type FileChange = { path: string; kind: "changed" | "new" | "deleted" | "conflict"; added: number; removed: number };
export type Plan = { title: string; total: number; done: number; tasks: string[]; isFinished: boolean };
export type Check = { label: string; isOk: boolean; summary: string; firstFailure: string };
export type Limits = { fiveHour?: number; fiveHourReset?: number; week?: number };

/** A bar's parts as cells: they fill the width, and a part that is there at all keeps at least one. */
export const cells = (parts: readonly number[], width: number): number[] => {
  const total = parts.reduce((a, b) => a + b, 0);
  if (total <= 0) return parts.map(() => 0);
  const out = parts.map((n) => (n > 0 ? Math.max(1, Math.round((n / total) * width)) : 0));
  const biggest = out.indexOf(Math.max(...out));
  out[biggest] = Math.max(1, out[biggest]! + width - out.reduce((a, b) => a + b, 0));
  return out;
};

export const duration = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m${s % 60}s`;
  return `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m`;
};

/** The last part of a path, on either slash. */
export const baseName = (path: string): string => path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || path;

// --- git

/** Reads `git status --porcelain=v2 --branch -z`: NUL-separated, so no path is ever quoted. */
export const parseStatus = (out: string): { git: Git; files: FileChange[] } => {
  const git: Git = { hasUpstream: false, ahead: 0, behind: 0, staged: 0, unstaged: 0, untracked: 0, conflicts: 0 };
  const files: FileChange[] = [];
  const fields = out.split("\0");
  for (let i = 0; i < fields.length; i++) {
    const line = fields[i]!;
    if (line.startsWith("# branch.upstream ")) git.hasUpstream = true;
    else if (line.startsWith("# branch.ab ")) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      git.ahead = Number(m?.[1] ?? 0);
      git.behind = Number(m?.[2] ?? 0);
    } else if (line.startsWith("? ")) {
      git.untracked++;
      files.push({ path: line.slice(2), kind: "new", added: 0, removed: 0 });
    } else if (line.startsWith("u ")) {
      git.conflicts++;
      files.push({ path: line.split(" ").slice(10).join(" "), kind: "conflict", added: 0, removed: 0 });
    } else if (line.startsWith("1 ") || line.startsWith("2 ")) {
      const isRename = line.startsWith("2 ");
      const [x, y] = [line[2]!, line[3]!];
      // A file staged and then changed again counts in both.
      if (x !== ".") git.staged++;
      if (y !== ".") git.unstaged++;
      files.push({ path: line.split(" ").slice(isRename ? 9 : 8).join(" "), kind: x === "D" || y === "D" ? "deleted" : x === "A" ? "new" : "changed", added: 0, removed: 0 });
      // A rename's old path follows as a field of its own.
      if (isRename) i++;
    }
  }
  return { git, files };
};

/** Adds the line counts of `git diff --numstat -z HEAD` to the files it names. */
export const withCounts = (files: FileChange[], numstat: string): FileChange[] => {
  const counts = new Map<string, [number, number]>();
  const fields = numstat.split("\0");
  for (let i = 0; i < fields.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([^]*)$/.exec(fields[i]!);
    if (!m) continue;
    // A rename leaves the path empty and puts the old and new ones in the next two fields.
    const path = m[3] || fields[(i += 2)] || "";
    counts.set(path, [Number(m[1]) || 0, Number(m[2]) || 0]);
  }
  return files.map((f) => ({ ...f, added: counts.get(f.path)?.[0] ?? 0, removed: counts.get(f.path)?.[1] ?? 0 }));
};

export const gitFact = (g: Git): Fact => {
  const kinds = [
    { n: g.conflicts, tone: "bad" as const, mark: "!" },
    { n: g.staged, tone: "ok" as const, mark: "+" },
    { n: g.unstaged, tone: "warn" as const, mark: "~" },
    { n: g.untracked, tone: "info" as const, mark: "?" },
  ].filter((k) => k.n > 0);
  const where = g.hasUpstream ? [g.ahead ? `↑${g.ahead}` : "", g.behind ? `↓${g.behind}` : ""].filter(Boolean).join(" ") : "not pushed";
  return {
    label: "git",
    parts: kinds.length ? kinds.map(({ n, tone }) => ({ n, tone })) : [{ n: 1, tone: "line" }],
    words: [
      ...(kinds.length ? kinds.map((k) => ({ text: `${k.mark}${k.n}`, tone: k.tone as Tone })) : [{ text: "clean", tone: "muted" as const }]),
      ...(where ? [{ text: where, tone: "muted" as const }] : []),
    ],
  };
};

export const cacheFact = (lastAt: number, ttl: number, now: number): Fact | null => {
  if (!lastAt || !ttl) return null;
  const left = Math.max(0, ttl - (now - lastAt));
  const tone: Tone = left > ttl / 2 ? "ok" : left > ttl / 6 ? "warn" : "bad";
  return {
    label: "cache",
    parts: [{ n: left, tone }, { n: ttl - left, tone: "line" }],
    words: [{ text: left ? (left >= 60_000 ? `${Math.ceil(left / 60_000)}m` : duration(left)) : "cold", tone }],
  };
};

// --- the plan the model reports

export type PlanInput = { title?: string; total?: number; done?: number; tasks?: string[]; finished?: boolean };

export const mergePlan = (held: Plan | null, input: PlanInput): Plan => {
  const title = input.title?.trim();
  // Another title, or anything after a finished plan, is a new one: no counts carry over.
  const base: Plan = held && !held.isFinished && (!title || title === held.title) ? held : { title: title || "Task", total: 0, done: 0, tasks: [], isFinished: false };
  const tasks = input.tasks?.map((t) => t.trim()).filter(Boolean) ?? base.tasks;
  const total = Math.max(0, Math.round(input.total ?? (input.tasks ? tasks.length : base.total)), tasks.length);
  const isFinished = input.finished ?? false;
  const done = isFinished ? total : Math.min(total, Math.max(0, Math.round(input.done ?? base.done)));
  return { title: base.title, total, done, tasks, isFinished };
};

// --- tests and builds

const CHECK =
  /(?:^|[;&|\n]\s*)(?:\w+=\S+\s+)*((?:npx |uv run |poetry run |python3? -m )?(?:pytest|jest|vitest|mypy|ruff|eslint|tsc|biome)\b[^;&|\n]*|(?:npm|pnpm|yarn|bun)(?: -\S+)*(?: run)? (?:test|build|lint|typecheck)\S*[^;&|\n]*|(?:cargo|go) (?:test|build|clippy|vet)\b[^;&|\n]*|(?:dotnet|flutter|\.\/gradlew|gradlew(?:\.bat)?|mvn) [^;&|\n]*(?:test|build)\b[^;&|\n]*|node [^;&|\n]*--test\b[^;&|\n]*)/;

/** What a shell command checked and how it ended; null when it is not a test, build or lint run. */
export const readCheck = (command: string, output: string, isError: boolean): Check | null => {
  const label = CHECK.exec(command)?.[1]?.trim();
  if (!label) return null;
  const text = output.replace(/\x1b\[[0-9;]*m/g, "").replace(/\r/g, "");
  // Vitest and Jest count files first, then tests: the `Tests` line is the one that says how many ran.
  const counts = /^[ \t]*Tests:?[ \t]+.*\d.*$/m.exec(text)?.[0] ?? text;
  const n = (word: string) => Number(new RegExp(`(\\d+) ${word}`).exec(counts)?.[1] ?? new RegExp(`^# ${word.slice(0, 4)} (\\d+)`, "m").exec(text)?.[1] ?? 0);
  const [passed, failed] = [n("passed"), n("failed")];
  const isOk = !isError && failed === 0;
  const summary = [passed ? `${passed} passed` : "", failed ? `${failed} failed` : ""].filter(Boolean).join(", ") || (isOk ? "ok" : "failed");
  return { label: label.length > 40 ? `${label.slice(0, 39)}…` : label, isOk, summary, firstFailure: isOk ? "" : (/^[ \t]*(?:FAILED|FAIL|ERROR|not ok \d+ -)\s+(.+)$/m.exec(text)?.[1]?.trim() ?? "") };
};

// --- limits

/** The 5-hour and weekly use a Claude subscription reports in its response headers; null when they are not there. */
export const readLimits = (headers: Record<string, string | undefined>): Limits | null => {
  const num = (name: string) => {
    const v = headers[`anthropic-ratelimit-unified-${name}`];
    return v === undefined || v === "" || Number.isNaN(Number(v)) ? undefined : Number(v);
  };
  const [five, week] = [num("5h-utilization"), num("7d-utilization")];
  if (five === undefined && week === undefined) return null;
  return { fiveHour: five === undefined ? undefined : five * 100, fiveHourReset: num("5h-reset"), week: week === undefined ? undefined : week * 100 };
};

// --- the status line

export type Segment = Word[];
export type StatusInput = { model?: string; effort?: string; place: string; branch?: string | null; context?: number | null; limits?: Limits | null; now: number };

const severity = (percent: number, calm: Tone): Tone => (percent >= 80 ? "bad" : percent >= 50 ? "warn" : calm);

export const statusSegments = (s: StatusInput): Segment[] => {
  const out: Segment[] = [];
  if (s.model) out.push([{ text: [s.model.replace(/\s*\(.*$/, ""), s.effort && s.effort !== "off" ? s.effort : ""].filter(Boolean).join(" "), tone: "clay" }]);
  out.push([{ text: s.place, tone: "blue" }, ...(s.branch ? [{ text: ` (${s.branch})`, tone: "heather" as const }] : [])]);
  if (s.context !== null && s.context !== undefined) {
    const u = Math.round(s.context);
    const n = Math.max(0, Math.min(10, Math.floor(u / 10)));
    out.push([{ text: `${"█".repeat(n)}${"░".repeat(10 - n)} ${u}%`, tone: severity(u, "green") }]);
  }
  if (s.limits?.fiveHour !== undefined) {
    const left = (s.limits.fiveHourReset ?? 0) * 1000 - s.now;
    const reset = left > 0 ? ` reset:${Math.floor(left / 3_600_000)}h ${Math.floor((left % 3_600_000) / 60_000)}m` : "";
    out.push([{ text: `5h:${Math.round(s.limits.fiveHour)}%${reset}`, tone: severity(s.limits.fiveHour, "cyan") }]);
  }
  if (s.limits?.week !== undefined) out.push([{ text: `wk:${Math.round(s.limits.week)}%`, tone: severity(s.limits.week, "cyan") }]);
  return out;
};

/** Segments laid on as few lines as they need; one never breaks across two. */
export const layOut = (widths: readonly number[], gap: number, width: number): number[][] => {
  const lines: number[][] = [[]];
  let used = 0;
  widths.forEach((w, i) => {
    const need = lines.at(-1)!.length ? w + gap : w;
    if (used + need > width && lines.at(-1)!.length) {
      lines.push([i]);
      used = w;
    } else {
      lines.at(-1)!.push(i);
      used += need;
    }
  });
  return lines.filter((l) => l.length);
};
