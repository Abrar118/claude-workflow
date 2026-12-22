import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { QueueItem } from '../types'

const PANE = 'prompt-queue'

const items = atom({ plugin: 'prompt-queue', key: 'items' } as const, [] as QueueItem[])
const project = atom({ plugin: 'prompt-queue', key: 'project' } as const, '')
const editing = atom({ plugin: 'prompt-queue', key: 'editing' } as const, null as number | null)
const armed = atom({ plugin: 'prompt-queue', key: 'armed' } as const, [] as number[])
const isAuto = atom({ plugin: 'prompt-queue', key: 'isAuto' } as const, false)
const isWorking = atom({ plugin: 'prompt-queue', key: 'isWorking' } as const, false)

// Claude's palette in mid tones, the same as prompt-deck's band.
const C = { ok: '#8ff0a4', warn: '#ffa348', next: '#ff7800', muted: '#9a9996' } as const

/** Adds a prompt at the end, or first when it starts with `!`. Empty text changes nothing. */
export function addItem(list: readonly QueueItem[], text: string): QueueItem[] {
  const isFirst = /^\s*!\s/.test(text)
  const value = text.replace(/^\s*!\s+/, '').trim()
  if (!value) return [...list]
  const item = { id: Math.max(0, ...list.map(x => x.id)) + 1, text: value }
  return isFirst ? [item, ...list] : [...list, item]
}

export function moveUp(list: readonly QueueItem[], id: number): QueueItem[] {
  const i = list.findIndex(x => x.id === id)
  if (i < 1) return [...list]
  return [...list.slice(0, i - 1), list[i]!, list[i - 1]!, ...list.slice(i + 1)]
}

export const readItems = (v: unknown): QueueItem[] =>
  (Array.isArray(v) ? v : []).filter((x): x is QueueItem => !!x && typeof x.id === 'number' && typeof x.text === 'string').map(x => ({ id: x.id, text: x.text }))

/** Whether Claude's answer ends by asking the person something: the queue must not answer for them. */
export const isAsking = (answer: string): boolean => /\?["'*_)`\s]*$/.test(answer.trim().split('\n').at(-1) ?? '')

// The project's stored list is the one that counts: sessions open side by side share it, so each change is made on
// what the store holds now and tried again if another session wrote in between.
async function change($: EngineInterface, fn: (list: QueueItem[]) => QueueItem[]): Promise<{ before: QueueItem[]; after: QueueItem[] }> {
  const key = `items:${await read($, project)}`
  for (let i = 0; i < 6; i++) {
    const held = (await $.store.get(key, { isVersioned: true })) as { value?: unknown; version: number }
    const before = readItems(held.value)
    const after = fn(before)
    const { isSet } = (await $.store.set(key, after, { ifVersion: held.version })) as { isSet: boolean }
    if (isSet) {
      await update($, items, () => after)
      return { before, after }
    }
  }
  throw new Error('the queue kept changing in another session')
}

// Shows what another session of the same project added or sent.
async function sync($: EngineInterface): Promise<void> {
  const held = readItems(await $.store.get(`items:${await read($, project)}`))
  if (JSON.stringify(held) !== JSON.stringify(await read($, items))) await update($, items, () => held)
}

const openPane = ($: EngineInterface, isFocused: boolean) =>
  $.ui.open({ id: PANE, title: 'Queue', backgroundColor: 'transparent', columns: 52, ...(isFocused ? { focus: true as const } : {}) })

// Takes the item out of the store, so no other session sends it too, then submits it; a failed send puts it back first.
async function submit($: EngineInterface, id: number): Promise<void> {
  const { before } = await change($, list => list.filter(x => x.id !== id))
  await update($, armed, l => l.filter(x => x !== id))
  const item = before.find(x => x.id === id)
  if (!item) return
  try {
    await $.prompt.submit({ text: item.text, asUser: true })
  } catch {
    await change($, list => [item, ...list.filter(x => x.id !== id)])
    $.ui.toast('Could not send that prompt; it is back in the queue')
  }
}

// While Claude works the item stays listed and goes when the turn ends; pressing again takes that back.
async function send($: EngineInterface, id: number): Promise<void> {
  if (await read($, isWorking)) await update($, armed, l => (l.includes(id) ? l.filter(x => x !== id) : [...l, id]))
  else await submit($, id)
}

async function sendNext($: EngineInterface, answer: string): Promise<void> {
  const list = await read($, items)
  const chosen = (await read($, armed)).find(id => list.some(x => x.id === id))
  if (chosen !== undefined) return submit($, chosen)
  if (!(await read($, isAuto)) || list.length === 0) return
  if (isAsking(answer)) {
    $.ui.toast('Queue waits: Claude asked you something')
    return
  }
  await submit($, list[0]!.id)
}

async function saveEdit($: EngineInterface, id: number, text: string): Promise<void> {
  const value = text.trim()
  if (value) await change($, list => list.map(x => (x.id === id ? { ...x, text: value } : x)))
  await update($, editing, () => null)
}

async function discard($: EngineInterface, id: number): Promise<void> {
  await change($, list => list.filter(x => x.id !== id))
  await update($, armed, l => l.filter(x => x !== id))
  await update($, editing, current => (current === id ? null : current))
}

async function addFrom($: EngineInterface, args: string): Promise<string> {
  if (!args.trim()) {
    await openPane($, true)
    return 'Queue opened. Type an idea in its box, or use /aq <prompt>. Start it with "! " to put it first.'
  }
  const { after } = await change($, list => addItem(list, args))
  await openPane($, false)
  return `Queued (${after.length} waiting).`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    // immediate: typed while Claude works, they run at Enter instead of waiting in Claude Code's input queue.
    await $.command.register({ name: 'add-queue', description: 'Queue a prompt to send later ("! " first puts it on top)', argumentHint: '<prompt>', immediate: true })
    await $.command.register({ name: 'aq', description: 'Short for /add-queue', argumentHint: '<prompt>', immediate: true })
    await $.command.register({ name: 'queue', description: 'Open the prompt queue; "next" sends the first, "auto" turns auto-send on or off', argumentHint: '[next|auto]', immediate: true })
    const cwd = await $.session.cwd()
    const r = await $.process.run(['git', '-C', cwd, 'rev-parse', '--show-toplevel']).catch(() => null)
    const root = r && r.exitCode === 0 && r.stdout.trim() ? r.stdout.trim() : cwd
    await update($, project, () => root)
    // Before 0.2 one list served every project: what it held comes here once.
    const old = readItems(await $.store.get('items'))
    if (old.length > 0) {
      await change($, list => old.reduce((l, x) => addItem(l, x.text), list))
      await $.store.delete('items')
    }
    await sync($)
    if ((await read($, items)).length > 0) void openPane($, false)
    $.clock.every(5000, () => void sync($))
    return result
  })

  on('command.run', { command: 'add-queue' }, async ($, e) => ({ text: await addFrom($, e.args) }))
  on('command.run', { command: 'aq' }, async ($, e) => ({ text: await addFrom($, e.args) }))

  on('command.run', { command: 'queue' }, async ($, e) => {
    const word = e.args.trim()
    if (word === 'auto') {
      const isOn = await update($, isAuto, v => !v)
      return { text: isOn ? 'Auto-send is on: the next prompt goes each time Claude finishes, unless it asked you something.' : 'Auto-send is off.' }
    }
    if (word === 'next') {
      const first = (await read($, items))[0]
      if (!first) return { text: 'Nothing is queued.' }
      const isLater = await read($, isWorking)
      // Not awaited: the prompt waits for this command to end.
      if (isLater) await update($, armed, l => [first.id, ...l.filter(x => x !== first.id)])
      else void submit($, first.id)
      return { text: isLater ? 'The first prompt goes when this turn ends.' : 'Sending the first prompt.' }
    }
    await openPane($, true)
    return { text: 'Queue opened.' }
  })

  on('turn.start', async ($, e, next) => {
    if (!e.agentId) await update($, isWorking, () => true)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId) return result
    await update($, isWorking, () => false)
    if (e.reason === 'answer') {
      const answer = e.answer
      // After the turn has fully closed, and not when the person typed something first.
      $.clock.after(800, () => {
        void (async () => {
          if (!(await read($, isWorking))) await sendNext($, answer)
        })()
      })
    } else if ((await read($, isAuto)) || (await read($, armed)).length > 0) {
      // An interrupt or an error is a reason to look, not to send more.
      await update($, isAuto, () => false)
      await update($, armed, () => [])
      if ((await read($, items)).length > 0) $.ui.toast('Queue paused: the turn did not finish')
    }
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (e.surface === 'mobile') return next(e)
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const list = await read($, items)
    const editingId = await read($, editing)
    const going = await read($, armed)
    const auto = await read($, isAuto)
    const busy = await read($, isWorking)

    return (
      <Box flexDirection="column" width={e.props.bodyColumns} paddingX={1} minHeight={e.props.scroll.bodyRows} backgroundColor="transparent">
        <Box justifyContent="space-between" gap={1}>
          <Text>
            <Text color={C.next} bold>Queue</Text>
            <Text color={C.muted}> · {list.length} waiting</Text>
          </Text>
          <Button key="auto" plain onPress={() => update($, isAuto, v => !v)}>
            <Text color={auto ? C.ok : C.muted}>{auto ? '● Auto-send on' : '○ Auto-send off'}</Text>
          </Button>
        </Box>
        <Input key="new" placeholder="Add a prompt… (! first = on top)" submitLabel="Queue" onSubmit={(value: string) => change($, l => addItem(l, value))} />
        {list.length === 0 && <Text color={C.muted}>Nothing queued. /aq &lt;prompt&gt; adds one from anywhere.</Text>}
        {list.map((item, i) => {
          const isGoing = going.includes(item.id)
          return (
            <Box key={`item-${item.id}`} flexDirection="column" marginTop={1}>
              <Text wrap="wrap">
                <Text color={C.next} bold>{i + 1}. </Text>
                {item.text.length > 280 ? `${item.text.slice(0, 279)}…` : item.text}
              </Text>
              {editingId === item.id ? (
                <Input key={`edit-${item.id}`} value={item.text} submitLabel="Save" autoFocus onSubmit={(value: string) => saveEdit($, item.id, value)} />
              ) : (
                <Box gap={2} paddingLeft={3}>
                  <Button key={`send-${item.id}`} plain onPress={() => send($, item.id)}>
                    <Text color={isGoing ? C.warn : C.ok}>{isGoing ? '◷ goes next, undo' : busy ? 'Send after this' : 'Send'}</Text>
                  </Button>
                  <Button key={`edit-btn-${item.id}`} label="Edit" plain onPress={() => update($, editing, () => item.id)} />
                  {i > 0 && <Button key={`up-${item.id}`} label="Up" plain onPress={() => change($, l => moveUp(l, item.id))} />}
                  <Button key={`discard-${item.id}`} label="Discard" plain onPress={() => discard($, item.id)} />
                </Box>
              )}
            </Box>
          )
        })}
      </Box>
    )
  })
}
