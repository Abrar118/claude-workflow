import { expect, test } from 'claude-code/testing'

const call = async ($: never, n: number) => {
  const at: number[] = []
  let last = ''
  for (let i = 1; i <= n; i++) {
    const r = (await ($ as { tool: { call: (e: unknown) => Promise<unknown> } }).tool.call({ tool: 'Bash', command: 'ls' })) as { context?: string[] }
    if (r.context?.length) at.push(i), (last = r.context[0]!)
  }
  return { at, last }
}

test('with no list: one nudge at 5 calls, then every 10', async ($, on) => {
  on('tool.call', () => ({ result: {} }))
  const r = await call($ as never, 20)
  expect(r.at).toEqual([5, 10, 20])
  expect(r.last).toContain('no task list')
})

test('a list agent-panel took without passing the call on still counts', async ($, on) => {
  let flow: unknown = null
  on('state.get', ($, e, next) => ((e as { plugin: string }).plugin === 'agent-panel' ? ({ value: { value: flow, version: 1 } } as never) : next(e)))
  on('tool.call', () => ({ result: {} }))
  expect((await call($ as never, 3)).at).toEqual([])
  flow = { title: 'Ship', done: 0, isFinished: false }
  // The call that sees the new list starts the count again.
  const r = await call($ as never, 10)
  expect(r.at).toEqual([10])
  expect(r.last).toContain('since the task list was updated')
  flow = { title: 'Ship', done: 1, isFinished: false }
  expect((await call($ as never, 9)).at).toEqual([])
})
