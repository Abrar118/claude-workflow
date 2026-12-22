// Stands in for Claude Code's own module: the values a mod keeps, in one file per agy conversation.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const load = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return {};
  }
};

export const atom = (ref, initial) => ({ key: `${ref.plugin}/${ref.key}`, initial });

export const read = async ($, a) => load($.stateFile)[a.key] ?? a.initial;

export const update = async ($, a, fn) => {
  const all = load($.stateFile);
  all[a.key] = fn(all[a.key] ?? a.initial);
  mkdirSync(dirname($.stateFile), { recursive: true });
  writeFileSync($.stateFile, JSON.stringify(all));
};
