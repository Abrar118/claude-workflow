import { isAbsolute, relative, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { duration, mergePlan, parseStatus, readCheck, withCounts } from "../lib/core.ts";
import type { Plan } from "../lib/core.ts";
import { emptyState, planRow, renderPanel } from "../lib/panel.ts";
import type { Agent } from "../lib/panel.ts";
import { painter } from "../lib/paint.ts";

const WIDGET = "agent-panel";
const SHELLS = new Set(["bash", "powershell"]);
const WRITERS = new Set(["edit", "write"]);

type AgentResult = { agent: string; task: string; status?: string; exitCode?: number | null; model?: string; usage?: { contextTokens?: number } };

// Pi has no subagents of its own; its example extension, and those built on it, report runs as `details.results`.
const agentResults = (result: unknown): AgentResult[] => {
  const list = (result as { details?: { results?: unknown } } | undefined)?.details?.results;
  return Array.isArray(list) ? list.filter((r): r is AgentResult => typeof r?.agent === "string" && typeof r?.task === "string") : [];
};

const textOf = (result: unknown): string => {
  const content = (result as { content?: unknown } | undefined)?.content;
  return Array.isArray(content) ? content.map((c) => (c?.type === "text" ? String(c.text) : "")).join("\n") : "";
};

const labelOf = (tool: string, args: Record<string, unknown>): string => {
  const what = args.command ?? args.path ?? args.pattern ?? args.query ?? args.task ?? "";
  return `${tool} ${typeof what === "string" ? what.replace(/\s+/g, " ") : ""}`.trim();
};

export default function agentPanel(pi: ExtensionAPI) {
  let state = emptyState();
  let root = "";
  let isOpen = false;
  let hasEnded = false;
  let redraw: (() => void) | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let isWorking = false;
  let turn = { startedAt: 0, tools: 0, cost: 0 };
  let gitRun: Promise<void> | undefined;
  let isGitStale = false;
  const args = new Map<string, Record<string, unknown>>();

  const touch = (ctx: ExtensionContext, path: unknown) => {
    if (typeof path !== "string" || !path) return;
    const rel = relative(root || ctx.cwd, isAbsolute(path) ? path : resolve(ctx.cwd, path)).replaceAll("\\", "/");
    if (rel && !rel.startsWith("..")) state.touched.add(rel);
  };

  const readGit = async (cwd: string) => {
    const git = (...a: string[]) => pi.exec("git", ["--no-optional-locks", ...a], { cwd: root || cwd, timeout: 10_000 }).catch(() => null);
    if (hasEnded) return;
    const status = await git("status", "--porcelain=v2", "--branch", "--untracked-files=all", "-z");
    // Pi refuses calls from a session that has ended, and one can end while git runs.
    if (hasEnded || status?.code !== 0) return;
    const { git: facts, files } = parseStatus(status.stdout);
    // A repo without a commit has no HEAD to compare with.
    const counts = await git("diff", "--numstat", "-z", "HEAD");
    state.git = facts;
    state.files = withCounts(files, counts?.code === 0 ? counts.stdout : "");
    redraw?.();
  };
  // One look at a time; a change during one asks for one more after it.
  const refreshGit = (cwd: string) => {
    if (gitRun) {
      isGitStale = true;
      return;
    }
    gitRun = readGit(cwd).finally(() => {
      gitRun = undefined;
      if (isGitStale) {
        isGitStale = false;
        refreshGit(cwd);
      }
    });
  };

  const setCacheTtl = (ctx: ExtensionContext) => {
    // Only Claude's cache has a lifetime Pi's settings give away: 5 minutes, or an hour when asked for.
    const isClaude = ctx.model?.api === "anthropic-messages";
    state.cacheTtl = isClaude ? (process.env.PI_CACHE_RETENTION === "long" ? 60 : 5) * 60_000 : 0;
  };

  // The session file holds all of it, so a resumed or forked session gets its own list back.
  const restore = (ctx: ExtensionContext) => {
    const { git, files } = state;
    state = { ...emptyState(), git, files };
    setCacheTtl(ctx);
    const paths = new Map<string, unknown>();
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type !== "message") continue;
      const m = entry.message;
      if (m.role === "toolResult" && m.toolName === "progress") state.plan = (m.details as { plan?: Plan } | undefined)?.plan ?? state.plan;
      if (m.role === "toolResult" && !m.isError) touch(ctx, paths.get(m.toolCallId));
      if (m.role !== "assistant") continue;
      state.cost += m.usage.cost.total;
      state.cacheAt = m.timestamp;
      for (const part of m.content) if (part.type === "toolCall" && WRITERS.has(part.name)) paths.set(part.id, part.arguments.path);
    }
  };

  // Part of the page above the editor, so the chat moves up for it instead of going under it.
  const show = (ctx: ExtensionContext) => {
    if (ctx.mode !== "tui") return;
    ctx.ui.setWidget(WIDGET, (tui, theme) => {
      redraw = () => tui.requestRender();
      const paint = painter(theme);
      return {
        invalidate() {},
        render: (width: number) => (isOpen ? renderPanel(state, paint, width, Math.max(6, Math.floor(tui.terminal.rows / 3)), Date.now()) : planRow(state.plan, paint, width)),
      };
    });
  };

  const toggle = (ctx: ExtensionContext) => {
    isOpen = !isOpen;
    if (isOpen) refreshGit(ctx.cwd);
    redraw?.();
  };

  pi.on("session_start", async (_event, ctx) => {
    hasEnded = false;
    show(ctx);
    const top = await pi.exec("git", ["rev-parse", "--show-toplevel"], { cwd: ctx.cwd, timeout: 5000 }).catch(() => null);
    if (hasEnded) return;
    root = top?.code === 0 ? top.stdout.trim() : "";
    restore(ctx);
    refreshGit(ctx.cwd);
    if (ctx.mode !== "tui") return;
    let ticks = 0;
    clearInterval(timer);
    // Clocks move each second while something runs; when idle only the cache does.
    timer = setInterval(() => {
      ticks++;
      if (isOpen && (isWorking || ticks % 15 === 0)) redraw?.();
    }, 1000);
    timer.unref();
  });
  pi.on("session_tree", (_event, ctx) => {
    restore(ctx);
    redraw?.();
  });
  pi.on("session_shutdown", () => {
    clearInterval(timer);
    hasEnded = true;
    redraw = undefined;
  });
  pi.on("model_select", (_event, ctx) => setCacheTtl(ctx));
  pi.on("cache_warming_decision", (event) => {
    if (event.action === "warm") state.cacheAt = Date.now();
  });

  pi.on("agent_start", () => {
    if (!isWorking) turn = { startedAt: Date.now(), tools: 0, cost: state.cost };
    isWorking = true;
  });
  pi.on("agent_settled", (_event, ctx) => {
    isWorking = false;
    const cost = state.cost - turn.cost;
    state.turn = [duration(Date.now() - turn.startedAt), `${turn.tools} tool${turn.tools === 1 ? "" : "s"}`, cost > 0 ? `$${cost.toFixed(2)}` : ""].filter(Boolean).join(" · ");
    state.calls = [];
    refreshGit(ctx.cwd);
    redraw?.();
  });
  pi.on("message_end", (event) => {
    if (event.message.role !== "assistant") return;
    state.cost += event.message.usage.cost.total;
    state.cacheAt = Date.now();
    redraw?.();
  });

  const setAgents = (id: string, result: unknown, isOver: boolean) => {
    const results = agentResults(result);
    if (results.length === 0) return;
    const held = new Map(state.agents.map((a) => [a.id, a]));
    results.forEach((r, i) => {
      const key = `${id}/${i}`;
      const isFailed = r.status ? r.status === "failed" || r.status === "aborted" : isOver && !!r.exitCode;
      const isDone = r.status ? r.status === "completed" : isOver;
      const old = held.get(key);
      const status: Agent["status"] = isFailed ? "failed" : isDone || isOver ? "done" : "running";
      held.set(key, { id: key, name: r.agent, task: r.task, model: r.model, tokens: r.usage?.contextTokens ?? 0, status, startedAt: old?.startedAt ?? Date.now(), endedAt: status === "running" ? undefined : (old?.endedAt ?? Date.now()) });
    });
    state.agents = [...held.values()].slice(-30);
  };

  pi.on("tool_execution_start", (event) => {
    turn.tools++;
    if (event.toolName === "progress") return;
    args.set(event.toolCallId, event.args ?? {});
    state.calls = [...state.calls, { id: event.toolCallId, label: labelOf(event.toolName, event.args ?? {}), startedAt: Date.now() }];
    redraw?.();
  });
  pi.on("tool_execution_update", (event) => {
    setAgents(event.toolCallId, event.partialResult, false);
    if (isOpen) redraw?.();
  });
  pi.on("tool_execution_end", (event, ctx) => {
    const input = args.get(event.toolCallId) ?? {};
    args.delete(event.toolCallId);
    state.calls = state.calls.filter((c) => c.id !== event.toolCallId);
    setAgents(event.toolCallId, event.result, true);
    if (WRITERS.has(event.toolName) && !event.isError) touch(ctx, input.path);
    if (SHELLS.has(event.toolName) && typeof input.command === "string") {
      const check = readCheck(input.command, textOf(event.result), event.isError);
      if (check) state.checks = [check, ...state.checks.filter((c) => c.label !== check.label)].slice(0, 4);
    }
    if (WRITERS.has(event.toolName) || SHELLS.has(event.toolName)) refreshGit(ctx.cwd);
    redraw?.();
  });

  pi.registerTool({
    name: "progress",
    label: "Progress",
    description: "Report the plan and progress of a multi-step task to the panel the user watches.",
    promptSnippet: "Show the user the task list and how far it is",
    promptGuidelines: [
      "Use progress for any task with 3 or more steps: call it before starting with title, total, tasks and done: 0, again each time a step is finished with the new done count, and once at the end with finished: true.",
    ],
    parameters: Type.Object({
      title: Type.Optional(Type.String({ description: "Short name of the whole task. A new title starts a new list." })),
      total: Type.Optional(Type.Number({ description: "Number of tasks" })),
      done: Type.Optional(Type.Number({ description: "Number of tasks finished and checked" })),
      tasks: Type.Optional(Type.Array(Type.String(), { description: "The tasks in order, a few words each" })),
      finished: Type.Optional(Type.Boolean({ description: "True once the whole task is closed" })),
    }),
    async execute(_id, params) {
      const plan = mergePlan(state.plan, params);
      state.plan = plan;
      redraw?.();
      return { content: [{ type: "text", text: plan.isFinished ? "ok: finished" : `ok: ${plan.done}/${plan.total}` }], details: { plan } };
    },
  });

  pi.registerCommand("panel", {
    description: "Show or hide the activity panel: tasks, session, agents, tests, files",
    handler: async (_args, ctx) => toggle(ctx),
  });
  pi.registerShortcut("alt+a", { description: "Show or hide the activity panel", handler: async (ctx) => toggle(ctx) });
}
