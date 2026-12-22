import { expect, mock, test } from 'claude-code/testing'

import { addItem, isAsking, moveUp, readItems } from '../hooks/register'

const PANE = { plugin: 'prompt-queue', component: 'Pane', requestId: 'prompt-queue', surface: 'terminal', props: { title: 'Queue', isFocused: false, bodyColumns: 52, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } } as const

test('adding, putting first, moving up, and reading what an older version stored', () => {
  let list = addItem([], 'first idea')
  list = addItem(list, 'second idea')
  expect(list).toEqual([{ id: 1, text: 'first idea' }, { id: 2, text: 'second idea' }])
  expect(addItem(list, '! urgent').map(x => x.text)).toEqual(['urgent', 'first idea', 'second idea'])
  expect(addItem(list, '   ')).toEqual(list)
  expect(moveUp(list, 2).map(x => x.id)).toEqual([2, 1])
  expect(moveUp(list, 1).map(x => x.id)).toEqual([1, 2])
  expect(readItems([{ id: 5, text: 'kept', status: 'queued' }, null, 'x'])).toEqual([{ id: 5, text: 'kept' }])
  expect([isAsking('Done.\nShall I push?'), isAsking('Why? Because.'), isAsking('**Want me to?**')]).toEqual([true, false, true])
})

const world = async ($: never, on: never, stored: Record<string, unknown> = {}) => {
  const o = on as (name: string, fn: (...a: never[]) => unknown) => void
  const clock = mock.clock(on, { now: 1000 })
  const store = new Map(Object.entries(stored).map(([k, value]) => [k, { value, version: 1 }]))
  const sent: string[] = []
  const fail = { isOn: false }
  const rival = { next: null as unknown }
  o('session.cwd', () => ({ value: '/repo/sub' }))
  o('session.start', () => ({ cwd: '/repo/sub' }))
  o('process.run', () => ({ value: { exitCode: 0, stdout: '/repo\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  o('command.register', () => ({ value: undefined }))
  o('ui.open', () => ({ value: { isPlaced: true } }))
  o('ui.toast', () => ({ value: undefined }))
  o('turn.start', () => ({ turnId: 't' }))
  o('turn.complete', (_: never, e: never) => ({ text: (e as { answer: string }).answer }))
  o('store.get', (_: never, e: never) => {
    const { key, isVersioned } = e as { key: string; isVersioned?: boolean }
    const held = store.get(key)
    return { value: held?.value, ...(isVersioned ? { version: held?.version ?? 0 } : {}) }
  })
  o('store.set', (_: never, e: never) => {
    const { key, value, ifVersion } = e as { key: string; value: unknown; ifVersion?: number }
    if (rival.next) {
      store.set(key, { value: rival.next, version: 50 })
      rival.next = null
    }
    if (ifVersion !== undefined && ifVersion !== (store.get(key)?.version ?? 0)) return { value: { isSet: false, version: store.get(key)?.version ?? 0 } }
    store.set(key, { value, version: (store.get(key)?.version ?? 0) + 1 })
    return { value: { isSet: true, version: store.get(key)!.version } }
  })
  o('store.delete', (_: never, e: never) => (store.delete((e as { key: string }).key), { value: { isDeleted: true, version: 0 } }))
  o('prompt.submit', (_: never, e: never) => {
    if (fail.isOn) throw new Error('no')
    sent.push((e as { text: string }).text)
    return { text: (e as { text: string }).text }
  })
  const s = $ as { session: { start: (e: unknown) => Promise<unknown> }; turn: { start: (e: unknown) => Promise<unknown>; complete: (e: unknown) => Promise<unknown> } }
  await s.session.start({ source: 'startup', cwd: '/repo/sub' })
  const begin = () => s.turn.start({ text: 'go', turnId: 't' }).catch(() => undefined)
  const end = async (answer = 'Done.', reason = 'answer') => {
    await s.turn.complete({ reason, answer, durationMs: 5, isAborted: reason === 'aborted', turnId: 't' })
    await clock.advance(900)
  }
  return { store, sent, begin, end, clock, fail, rival }
}

test('the old shared list moves to this project, kept by its git root', async ($, on) => {
  const w = await world($ as never, on as never, { items: [{ id: 3, text: 'old one', status: 'queued' }] })
  expect(w.store.get('items:/repo')?.value).toEqual([{ id: 1, text: 'old one' }])
  expect(w.store.has('items')).toBe(false)
})

test('sent while Claude works, a prompt stays listed and goes when the turn ends', async ($, on) => {
  const w = await world($ as never, on as never, { 'items:/repo': [{ id: 1, text: 'one' }, { id: 2, text: 'two' }] })
  await w.begin()
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'send-2' })
  expect(w.sent).toEqual([])
  expect(await pane.find({ text: /goes next/ })).toBeDefined()
  await w.end()
  expect(w.sent).toEqual(['two'])
  expect(w.store.get('items:/repo')?.value).toEqual([{ id: 1, text: 'one' }])
  // Nothing else goes by itself with auto-send off.
  await w.begin()
  await w.end()
  expect(w.sent).toEqual(['two'])
})

test('auto-send takes the first each time, waits on a question, and stops on an interrupt', async ($, on) => {
  const w = await world($ as never, on as never, { 'items:/repo': [{ id: 1, text: 'one' }, { id: 2, text: 'two' }, { id: 3, text: 'three' }] })
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'auto' })
  await w.begin()
  await w.end()
  expect(w.sent).toEqual(['one'])
  await w.begin()
  await w.end('Should I also update the docs?')
  expect(w.sent).toEqual(['one'])
  await w.begin()
  await w.end('', 'aborted')
  await w.begin()
  await w.end()
  expect(w.sent).toEqual(['one'])
  expect(await pane.find({ text: /Auto-send off/ })).toBeDefined()
})

test('a change made while another session writes keeps both; a failed send goes back first', async ($, on) => {
  const w = await world($ as never, on as never, { 'items:/repo': [{ id: 1, text: 'one' }] })
  const pane = await $.ui.mount(PANE)
  w.rival.next = [{ id: 1, text: 'one' }, { id: 2, text: 'theirs' }]
  await pane.input({ key: 'new', text: 'mine' })
  expect((w.store.get('items:/repo')!.value as { text: string }[]).map(x => x.text)).toEqual(['one', 'theirs', 'mine'])
  w.fail.isOn = true
  await pane.press({ key: 'send-2' })
  await w.clock.advance(100)
  expect((w.store.get('items:/repo')!.value as { text: string }[]).map(x => x.text)).toEqual(['theirs', 'one', 'mine'])
  expect(w.sent).toEqual([])
})
