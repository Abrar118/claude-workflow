import { expect, mock, test } from 'claude-code/testing'

import { githubRequest, gitlabRequest, gitlabRun, hostOf, lineOf, statusOf } from '../hooks/parse'

const MR = { iid: 240, title: 'Draft: feat(X-1): add y', web_url: 'https://gitlab.com/a/b/-/merge_requests/240', source_branch: 'X-1', draft: true, detailed_merge_status: 'not_approved', head_pipeline: { id: 9, status: 'failed', web_url: 'https://gitlab.com/p/9' } }
const JOBS = [
  { name: 'unit', status: 'success', duration: 291.3, web_url: 'https://gitlab.com/j/1', allow_failure: false },
  { name: 'e2e 2/4', status: 'failed', duration: 777, web_url: 'https://gitlab.com/j/2', allow_failure: false },
  { name: 'evals', status: 'manual', duration: null, web_url: 'https://gitlab.com/j/3', allow_failure: true },
  { name: 'audit', status: 'failed', duration: 5, web_url: 'https://gitlab.com/j/4', allow_failure: true },
]
const PANE = { plugin: 'pipelines', component: 'Pane', requestId: 'pipelines', props: { title: 'Pipelines', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } } as const

test('both hosts read into one shape', () => {
  expect([hostOf('https://gitlab.com/a/b.git'), hostOf('git@github.com:a/b.git'), hostOf('')]).toEqual(['gitlab', 'github', null])
  expect(['SUCCESS', 'failure', 'IN_PROGRESS', 'queued', 'cancelled'].map(statusOf)).toEqual(['success', 'failed', 'running', 'pending', 'canceled'])
  expect(gitlabRequest(MR)).toMatchObject({ id: 240, title: 'feat(X-1): add y', isDraft: true, note: 'needs approval', status: 'failed' })
  expect(gitlabRun(MR.head_pipeline, JOBS)!.jobs.map(j => `${j.name}:${j.status}`)).toEqual(['e2e 2/4:failed', 'evals:manual', 'audit:skipped', 'unit:success'])
  expect(lineOf('!240', gitlabRun(MR.head_pipeline, JOBS))).toEqual({ ref: '!240', tone: 'bad', text: 'pipeline failed (1 job)', jobs: { ok: 1, bad: 1, busy: 0, wait: 0 } })
  const pr = githubRequest({ number: 7, title: 't', url: 'u', state: 'OPEN', isDraft: false, reviewDecision: 'APPROVED', headRefName: 'b', statusCheckRollup: [{ name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }, { name: 'e2e', status: 'IN_PROGRESS', conclusion: '' }] })!
  expect(pr.request).toMatchObject({ note: 'approved', status: 'running' })
  expect(lineOf('#7', pr.run)).toEqual({ ref: '#7', tone: 'busy', text: 'pipeline running 1/2', jobs: { ok: 1, bad: 0, busy: 1, wait: 0 } })
  expect(gitlabRequest(null)).toBeNull()
})

const world = (on: never, answer: { status: string; isDown?: boolean }) => {
  const o = on as (name: string, fn: (...a: never[]) => unknown) => void
  const seen = { toasts: [] as string[], opened: [] as string[], filled: '' }
  o('session.cwd', () => ({ value: '/repo' }))
  o('session.start', () => ({ cwd: '/repo' }))
  o('command.register', () => ({ value: undefined }))
  o('ui.open', (_: never, e: never) => (seen.opened.push((e as { id: string }).id), { value: { isPlaced: true } }))
  o('ui.toast', (_: never, e: never) => (seen.toasts.push(JSON.stringify(e)), { value: undefined }))
  o('prompt.fill', (_: never, e: never) => ((seen.filled = (e as { text: string }).text), { isFilled: true }))
  o('process.run', (_: never, e: never) => {
    const argv = (e as { argv: string[] }).argv
    const url = argv.at(-1)!
    const run = { ...MR.head_pipeline, status: answer.status }
    const say = (stdout: unknown) => ({ value: { exitCode: 0, stdout: typeof stdout === 'string' ? stdout : JSON.stringify(stdout), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (argv[0] === 'git') return say(argv.includes('remote') ? 'https://gitlab.com/a/b.git' : 'X-1\n')
    if (answer.isDown) return { value: { exitCode: 1, stdout: '', stderr: 'timeout', isStdoutTruncated: false, isStderrTruncated: false } }
    if (url.includes('/jobs')) return say(JOBS.map(j => (j.name === 'e2e 2/4' ? { ...j, status: answer.status } : j)))
    if (url.includes('created_by_me')) return say([{ iid: 240 }, { iid: 231 }])
    if (url.endsWith('/231')) return say({ ...MR, iid: 231, title: 'other work', source_branch: 'X-2', head_pipeline: { id: 3, status: 'success' } })
    if (url.endsWith('/240')) return say({ ...MR, head_pipeline: run })
    return say([{ iid: 240 }])
  })
  return seen
}

test('the tab opens with the branch, its failed job and your other MRs; a failed job can be handed to Claude', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const seen = world(on as never, { status: 'failed' })
  await $.session.start({ source: 'startup', cwd: '/repo' } as never)
  await clock.advance(3100)
  expect(seen.opened).toEqual(['pipelines'])
  for (const surface of ['terminal', 'desktop'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    const drawn = JSON.stringify(await pane.drawn())
    for (const s of ['X-1', '!240', 'needs approval', 'e2e 2/4', 'other work', '!231']) expect(drawn).toContain(s)
    await pane.press({ key: 'ask-0' })
    expect(seen.filled).toContain('"e2e 2/4" job failed in the pipeline for !240')
    await pane.unmount()
  }
})

test('a run that ends is said once; a lost connection keeps the last result', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const answer = { status: 'running', isDown: false }
  const seen = world(on as never, answer)
  await $.session.start({ source: 'startup', cwd: '/repo' } as never)
  await clock.advance(3100)
  answer.status = 'success'
  await clock.advance(60_000)
  await clock.advance(400_000)
  expect(seen.toasts.length).toBe(1)
  expect(seen.toasts[0]).toContain('!240 pipeline passed')
  answer.isDown = true
  await clock.advance(400_000)
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ text: /Could not reach GitLab/ })).toBeDefined()
  expect(await pane.find({ text: /✔ success/ })).toBeDefined()
})
