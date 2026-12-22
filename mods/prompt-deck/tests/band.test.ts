import { expect, mock, test } from 'claude-code/testing'

import { parseGit } from '../hooks/register'

const BAND = {
  plugin: 'prompt-deck',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isWorking: false, maxRows: 8, bodyColumns: 80, scroll: { offset: 0, bodyRows: 8 }, view: {} },
} as const

const start = async ($: never, on: never, o: { tokens?: number; percent?: number; status?: string } = {}) => {
  const hook = on as (name: string, fn: (...a: never[]) => unknown) => void
  const clock = mock.clock(on, { now: 1000 })
  hook('process.run', () => ({ value: { exitCode: 0, stdout: `# branch.head X-1\n# branch.upstream o/X-1\n# branch.ab +0 -0\n${o.status ?? ''}`, stderr: '' } }))
  hook('session.cwd', () => ({ value: '/repo' }))
  hook('session.start', () => ({ cwd: '/repo' }))
  hook('session.usage', () => ({ value: { startedAt: 0, context: { percent: o.percent ?? 12, tokens: 24_000, window: 200_000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 37 }], cost: { usd: 1.94 } } }))
  hook('command.register', () => ({ value: undefined }))
  hook('ui.toast', () => ({ value: undefined }))
  hook('turn.complete', (_: never, e: never) => ({ text: (e as { answer: string }).answer }))
  hook('prompt.suggest', () => ({ isShown: true }))
  await ($ as { session: { start: (e: unknown) => Promise<unknown> } }).session.start({ source: 'startup', cwd: '/repo' })
  return clock
}
const at = (bodyColumns: number) => ({ ...BAND, props: { ...BAND.props, bodyColumns }, surface: 'terminal' as const })

test('a small screen with nothing to say has no row; what the status line shows is never repeated', async ($, on) => {
  await start($ as never, on as never)
  const small = await $.ui.mount(at(80))
  expect(await small.find({ type: 'Button' })).toBeUndefined()
  await small.unmount()
})

test('commit is offered on a wide screen when files changed', async ($, on) => {
  await start($ as never, on as never, { status: '? a.txt\n' })
  const wide = await $.ui.mount(at(140))
  expect(await wide.find({ key: 'ship' })).toBeDefined()
  expect(await wide.find({ text: /37%|\$1\.94|X-1/ })).toBeUndefined()
  await wide.unmount()
})

test('a full context and a cache about to go cold are said, on any width', async ($, on) => {
  const clock = await start($ as never, on as never, { percent: 91 })
  const full = await $.ui.mount(at(80))
  expect(await full.find({ text: /compacts soon \(91%\)/ })).toBeDefined()
  expect(await full.find({ key: 'compact' })).toBeDefined()
  await full.unmount()
  await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 5, isAborted: false, turnId: 't1' } as never)
  await clock.advance(55 * 60_000)
  const hot = await $.ui.mount(at(80))
  expect(await hot.find({ text: /cache [45]:\d\d/ })).toBeDefined()
  await hot.unmount()
  await clock.advance(10 * 60_000)
  const cold = await $.ui.mount(at(80))
  expect(await cold.find({ text: /cache cold/ })).toBeDefined()
})

test('the /limits pane draws cards on the desktop and rows on the terminal', async ($, on) => {
  on('process.run', () => ({ value: { exitCode: 0, stdout: '# branch.head main\n', stderr: '' } }))
  mock.clock(on, { now: 1000 })
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.start', () => ({ cwd: '/repo' }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { percent: 12, tokens: 24_000, window: 200_000, breakdown: { categories: [{ name: 'Messages', tokens: 9000 }] } },
      rateLimits: [{ kind: 'five_hour', percentUsed: 37 }],
      cost: { usd: 1.94 },
    },
  }))
  on('command.register', () => ({ value: undefined }))
  await $.session.start({ source: 'startup', cwd: '/repo' })
  const props = { title: 'Usage', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} }
  const term = await $.ui.mount({ plugin: 'prompt-deck', component: 'Pane', requestId: 'limits', surface: 'terminal', props } as never)
  expect(await term.find({ text: /PLAN LIMITS/ })).toBeDefined()
  await term.unmount()
  const desk = await $.ui.mount({ plugin: 'prompt-deck', component: 'Pane', requestId: 'limits', surface: 'desktop', props } as never)
  const drawn = JSON.stringify(await desk.drawn())
  expect(drawn).toMatch(/Plan limits: 5-hour 37%/)
  expect(drawn).toMatch(/Cache: Unknown/)
  expect(drawn).toMatch(/Context: 24\.0k of 200\.0k/)
})

test('git status reads branch, upstream, ahead/behind and files by kind', () => {
  const g = parseGit(
    [
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -1',
      '1 M. N... 100644 100644 100644 a b src/a.ts',
      '1 .M N... 100644 100644 100644 a b src/b.ts',
      '1 MM N... 100644 100644 100644 a b src/c.ts',
      'u UU N... 100644 100644 100644 100644 a b c src/d.ts',
      '? notes.txt',
    ].join('\n'),
  )
  expect(g).toEqual({ branch: 'main', ahead: 2, behind: 1, hasUpstream: true, staged: 2, unstaged: 2, untracked: 1, conflicts: 1 })
  expect(parseGit('# branch.head feature\n')?.hasUpstream).toBe(false)
})
