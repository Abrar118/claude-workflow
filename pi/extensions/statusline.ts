import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { baseName, layOut, readLimits, statusSegments } from "../lib/core.ts";
import type { Limits } from "../lib/core.ts";
import { painter } from "../lib/paint.ts";

/** Model and effort | repo (branch) | context bar | 5h | week, in place of Pi's footer. `/statusline` switches back. */
export default function statusline(pi: ExtensionAPI) {
  let limits: Limits | null = null;
  let place = "";
  let isOn = true;
  let redraw: (() => void) | undefined;

  const show = (ctx: ExtensionContext) => {
    if (ctx.mode !== "tui") return;
    if (!isOn) {
      redraw = undefined;
      ctx.ui.setFooter(undefined);
      return;
    }
    ctx.ui.setFooter((tui, theme, data) => {
      redraw = () => tui.requestRender();
      const paint = painter(theme);
      const stopWatching = data.onBranchChange(() => tui.requestRender());
      return {
        dispose: stopWatching,
        invalidate() {},
        render(width: number): string[] {
          const segments = statusSegments({
            model: ctx.model?.name ?? ctx.model?.id,
            effort: ctx.model?.reasoning ? pi.getThinkingLevel() : undefined,
            place: place || baseName(ctx.cwd),
            branch: data.getGitBranch(),
            context: ctx.getContextUsage()?.percent,
            limits,
            now: Date.now(),
          }).map((words) => words.map((w) => paint.fg(w.tone, w.text)).join(""));
          // What other extensions put in the footer stays in it.
          const all = [...segments, ...[...data.getExtensionStatuses().values()].map((s) => s.replace(/[\r\n\t]+/g, " "))];
          return layOut(all.map((s) => visibleWidth(s)), 3, width).map((line) => truncateToWidth(line.map((i) => all[i]).join(paint.fg("muted", " | ")), width));
        },
      };
    });
  };

  pi.on("session_start", async (_event, ctx) => {
    show(ctx);
    const top = await pi.exec("git", ["rev-parse", "--show-toplevel"], { cwd: ctx.cwd, timeout: 5000 }).catch(() => null);
    if (top?.code === 0 && top.stdout.trim()) place = baseName(top.stdout.trim());
    redraw?.();
  });
  pi.on("after_provider_response", (event) => {
    const found = readLimits(event.headers);
    if (!found) return;
    limits = { ...limits, ...Object.fromEntries(Object.entries(found).filter(([, v]) => v !== undefined)) };
    redraw?.();
  });
  // Another provider's limits say nothing about this one's.
  pi.on("model_select", (event) => {
    if (event.model.provider !== event.previousModel?.provider) limits = null;
    redraw?.();
  });
  pi.on("thinking_level_select", () => redraw?.());
  pi.on("session_shutdown", () => {
    redraw = undefined;
  });

  pi.registerCommand("statusline", {
    description: "Switch between this status line and Pi's own footer",
    handler: async (_args, ctx) => {
      isOn = !isOn;
      show(ctx);
      ctx.ui.notify(isOn ? "Status line on." : "Pi's own footer is back.", "info");
    },
  });
}
