import type { EngineInterface, Register } from 'claude-code'

const PROGRESS = 'mcp__agent-panel__progress'
// Calls that keep a task list too.
const LISTS = /^(TodoWrite|TaskCreate|TaskUpdate)$/
// First nudge when a turn has no list, then one per this many calls without an update.
const FIRST = 5
const EVERY = 10

type Flow = { isFinished?: boolean } | null

// agent-panel answers `progress` itself, so this mod may never hear the call: the list it keeps is what tells.
async function readFlow($: EngineInterface): Promise<Flow> {
  const held = await $.state.get({ plugin: 'agent-panel', key: 'flow' } as never).catch(() => null)
  return (held as { value?: Flow } | null)?.value ?? null
}

export const register: Register = on => {
  let sinceUpdate = 0
  let hasList = false
  let seen: string | undefined

  // Whether the list changed since the last look; the first look only takes note of it.
  const sync = (flow: Flow): boolean => {
    const text = JSON.stringify(flow)
    if (seen !== undefined && text !== seen) {
      sinceUpdate = 0
      hasList = flow !== null
    }
    seen = text
    return flow !== null && flow.isFinished !== true
  }

  // Main loop only: subagents report through their own step tool.
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) {
      const isOpen = sync(await readFlow($))
      sinceUpdate = 0
      hasList = isOpen
    }
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    if (e.agentId) return next(e)
    if (e.tool === PROGRESS || LISTS.test(e.tool)) {
      sinceUpdate = 0
      hasList = true
      return next(e)
    }
    const result = await next(e)
    if (result.deny !== undefined) return result
    sync(await readFlow($))
    sinceUpdate += 1
    if (sinceUpdate % EVERY !== 0 && (hasList || sinceUpdate !== FIRST)) return result
    const note = hasList
      ? `progress-guard: ${sinceUpdate} tool calls since the task list was updated. If a step is finished, call progress with the new done count.`
      : `progress-guard: ${sinceUpdate} tool calls and no task list. If this task has 3 or more steps, call progress now with title, total, tasks and done.`
    return { ...result, context: [...(result.context ?? []), note] }
  })

  on('turn.complete', async ($, e, next) => {
    if (!e.agentId && e.reason === 'answer' && sync(await readFlow($))) $.ui.toast('progress-guard: task list left open')
    return next(e)
  })
}
