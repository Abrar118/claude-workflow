import { foregroundAnsi, parseColor, type TerminalColorMode } from "@earendil-works/pi-tui";
import type { Tone } from "./core.ts";

/** The colors of the Claude Code mods and of statusline.ps1, whatever Pi theme is on. */
export const COLORS: Record<Tone, string> = {
  clay: "#ff7800",
  ok: "#8ff0a4",
  warn: "#ffa348",
  bad: "#f66151",
  info: "#99c1f1",
  heather: "#dc8add",
  muted: "#9a9996",
  line: "#4f4f4f",
  blue: "#62a0ea",
  green: "#57e389",
  cyan: "#5bc8af",
};

export type Paint = { fg: (tone: Tone, text: string) => string; bold: (text: string) => string };

/** Exact colors where the terminal has 24-bit color, the nearest of the 256 elsewhere (macOS Terminal). */
export const painter = (theme: { getColorMode(): TerminalColorMode; bold(text: string): string }): Paint => ({
  fg: (tone, text) => `${foregroundAnsi(parseColor(COLORS[tone]), theme.getColorMode())}${text}\x1b[39m`,
  bold: (text) => theme.bold(text),
});
