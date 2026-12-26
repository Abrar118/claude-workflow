// Runs of the Antigravity CLI (`agy --print …`) that the main conversation starts from its shell, shown as agents.
import type { Job, Run } from '../types'

export type AgyRun = { model: string; effort?: string; log?: string }
type Task = { id: string; type: string; description: string; command?: string }

const AGY = /(?:^|[\n;&|(]|\b(?:do|then|time|nohup)\s)\s*(?:\w+=\S*\s+)*(?:[^\s;&|(]*\/)?agy\s+([^\n;&|]*(?:>&?[^\n;|]*)?)/g

/** The non-interactive `agy` runs a shell command starts, one per model of a `for` loop; empty when it starts none. */
export function agyRuns(command: string): AgyRun[] {
  // The body of a heredoc is text, not commands.
  const code = command.replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2\b/g, ' ')
  const vars = new Map<string, string[]>()
  for (const m of code.matchAll(/(?:^|[\s;&(])(\w+)=["']?([\w./-]+)/g)) vars.set(m[1]!, [m[2]!])
  for (const m of code.matchAll(/\bfor\s+(\w+)\s+in\s+([^;\n]+)/g)) vars.set(m[1]!, m[2]!.trim().split(/\s+/))
  const fill = (s: string, pick: ReadonlyMap<string, string>): string =>
    s.replace(/\$\{?(\w+)\}?/g, (all, name: string) => pick.get(name) ?? vars.get(name)?.[0] ?? all)

  const out: AgyRun[] = []
  for (const m of code.matchAll(AGY)) {
    const args = m[1]!
    if (!/(?:^|\s)(?:--print|--prompt|-p)(?=[\s="']|$)/.test(args)) continue
    const raw = /--model[=\s]+["']?([^\s"']+)/.exec(args)?.[1] ?? 'gemini'
    const loop = /^\$\{?(\w+)\}?$/.exec(raw)?.[1]
    for (const value of (loop && vars.get(loop)) || [raw]) {
      const pick = new Map(loop ? [[loop, value]] : [])
      const parts = /^(.*?)(?:-(low|medium|high|xhigh|max))?$/.exec(value)!
      const log = fill(/>\s*["']?([^\s"'&>]+)/.exec(args)?.[1] ?? '', pick)
      out.push({
        model: parts[1]!.startsWith('$') ? 'gemini' : parts[1]!,
        effort: /--effort[=\s]+(\w+)/.exec(args)?.[1] ?? parts[2],
        log: log.startsWith('/') && !log.includes('$') && !log.startsWith('/dev/') ? log : undefined,
      })
    }
  }
  return out
}

export const newRuns = (found: AgyRun[], id: string, description: string, at: number, taskId?: string): Run[] =>
  found.map((x, i) => ({
    id: `agy:${id}:${i}`,
    type: 'Antigravity',
    description,
    model: x.model,
    effort: x.effort,
    log: x.log,
    taskId,
    status: 'running',
    startedAt: at,
    // The CLI does not say how full its context is, so none is drawn.
    contextTokens: 0,
    contextMax: 0,
    requests: 0,
  }))

/** A run in the background ends when its shell task does. */
export const followJobs = (list: Run[], jobs: Job[]): Run[] =>
  list.map(r => {
    const j = r.taskId && r.status === 'running' ? jobs.find(x => x.taskId === r.taskId) : undefined
    return j && j.status !== 'running' ? { ...r, status: j.status, endedAt: j.endedAt } : r
  })

/** Adds runs the panel did not see start, from the engine's own list of tasks still running. */
export const adoptRuns = (list: Run[], tasks: Task[], at: number): Run[] => [
  ...list,
  ...tasks.filter(t => t.type !== 'subagent' && !list.some(r => r.taskId === t.id)).flatMap(t => newRuns(agyRuns(t.command ?? ''), t.id, t.description || 'Antigravity run', at, t.id)),
]
