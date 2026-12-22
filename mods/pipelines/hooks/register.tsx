import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Ci, Host, Request, Run, Status } from '../types'
import { githubRequest, githubRun, gitlabRequest, gitlabRun, hostOf, isLive, json, lineOf } from './parse'

const ci = atom({ plugin: 'pipelines', key: 'ci' } as const, null as Ci | null)
const mine = atom({ plugin: 'pipelines', key: 'mine' } as const, [] as Request[])
const mineAt = atom({ plugin: 'pipelines', key: 'mineAt' } as const, 0)
const line = atom({ plugin: 'pipelines', key: 'line' } as const, null)
const problem = atom({ plugin: 'pipelines', key: 'problem' } as const, '')
const isLoading = atom({ plugin: 'pipelines', key: 'isLoading' } as const, false)

const PANE = 'pipelines'
const TICK = 20_000
const WHILE_RUNNING = 30_000
const WHILE_QUIET = 5 * 60_000
const PR_FIELDS = 'number,title,url,state,isDraft,reviewDecision,headRefName,headRefOid,statusCheckRollup'

// Claude's palette in mid tones, the same as prompt-deck's band.
const C = { ok: '#8ff0a4', warn: '#ffa348', bad: '#f66151', info: '#99c1f1', next: '#ff7800', heather: '#dc8add', muted: '#9a9996' } as const
const MARK: Record<Status, string> = { success: '✔', failed: '✘', running: '●', pending: '○', manual: '▷', canceled: '⊘', skipped: '–' }
const COLOR: Record<Status, string> = { success: C.ok, failed: C.bad, running: C.next, pending: C.info, manual: C.muted, canceled: C.muted, skipped: C.muted }

const took = (s: number): string => (s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : s ? `${s}s` : '')
const refOf = (host: Host, r: Request | null, branch: string): string => (r ? `${host === 'gitlab' ? '!' : '#'}${r.id}` : branch)

// What a command printed, or null when it failed.
async function out($: EngineInterface, argv: string[]): Promise<string | null> {
  const r = await $.process.run(argv, { cwd: await $.session.cwd(), timeoutMs: 20_000 }).catch(() => null)
  return r && r.exitCode === 0 ? r.stdout : null
}

async function gitlab($: EngineInterface, branch: string): Promise<Omit<Ci, 'host' | 'branch' | 'checkedAt'> | null> {
  const ref = encodeURIComponent(branch)
  const found = await out($, ['glab', 'api', `projects/:id/merge_requests?state=opened&source_branch=${ref}&per_page=1`])
  if (found === null) return null
  const first = (json(found) as { iid?: number }[] | null)?.[0]
  // Only the single-MR endpoint names the MR's own pipeline.
  const full = first?.iid ? json((await out($, ['glab', 'api', `projects/:id/merge_requests/${first.iid}`])) ?? '') : null
  let pipeline = (full as { head_pipeline?: { id?: number } } | null)?.head_pipeline ?? null
  if (!pipeline) pipeline = (json((await out($, ['glab', 'api', `projects/:id/pipelines?ref=${ref}&per_page=1`])) ?? '') as { id?: number }[] | null)?.[0] ?? null
  const jobs = pipeline?.id ? json((await out($, ['glab', 'api', `projects/:id/pipelines/${pipeline.id}/jobs?per_page=100`])) ?? '') : null
  return { request: gitlabRequest(full), run: gitlabRun(pipeline, jobs) }
}

async function github($: EngineInterface, branch: string): Promise<Omit<Ci, 'host' | 'branch' | 'checkedAt'> | null> {
  const found = await out($, ['gh', 'pr', 'list', '--head', branch, '--state', 'open', '--limit', '1', '--json', PR_FIELDS])
  if (found === null) return null
  const pr = githubRequest((json(found) as unknown[] | null)?.[0])
  if (pr?.run) return pr
  const last = (json((await out($, ['gh', 'run', 'list', '--branch', branch, '--limit', '1', '--json', 'databaseId'])) ?? '') as { databaseId?: number }[] | null)?.[0]
  const run = last?.databaseId ? json((await out($, ['gh', 'run', 'view', String(last.databaseId), '--json', 'databaseId,status,conclusion,url,jobs'])) ?? '') : null
  return { request: pr?.request ?? null, run: githubRun(run) }
}

async function myRequests($: EngineInterface, host: Host): Promise<Request[] | null> {
  if (host === 'github') {
    const found = await out($, ['gh', 'pr', 'list', '--author', '@me', '--state', 'open', '--limit', '8', '--json', PR_FIELDS])
    return found === null ? null : ((json(found) as unknown[] | null) ?? []).map(p => githubRequest(p)?.request).filter((r): r is Request => !!r)
  }
  const found = await out($, ['glab', 'api', 'projects/:id/merge_requests?state=opened&scope=created_by_me&per_page=8'])
  if (found === null) return null
  const ids = ((json(found) as { iid?: number }[] | null) ?? []).map(m => m.iid).filter((n): n is number => typeof n === 'number')
  const full = await Promise.all(ids.map(id => out($, ['glab', 'api', `projects/:id/merge_requests/${id}`])))
  return full.map(s => gitlabRequest(json(s ?? ''))).filter((r): r is Request => !!r)
}

// Says once that a run ended: only when this session saw it running.
function ended($: EngineInterface, ref: string, before: Status | null | undefined, now: Status | null | undefined): void {
  if (!isLive(before) || !now || isLive(now)) return
  $.ui.toast(now === 'success' ? `✔ ${ref} pipeline passed` : now === 'failed' ? `✘ ${ref} pipeline failed. /pipelines shows the job` : `${ref} pipeline ${now}`)
}

async function refresh($: EngineInterface, isFull: boolean): Promise<void> {
  if (await read($, isLoading)) return
  await update($, isLoading, () => true)
  try {
    const host = hostOf((await out($, ['git', 'remote', 'get-url', 'origin'])) ?? '')
    const branch = ((await out($, ['git', 'branch', '--show-current'])) ?? '').trim()
    if (!host || !branch) {
      await update($, ci, () => null)
      await update($, line, () => null)
      await update($, problem, () => (host ? 'No branch is checked out.' : 'This folder has no GitLab or GitHub remote.'))
      return
    }
    const before = await read($, ci)
    const at = await $.clock.now()
    const got = host === 'gitlab' ? await gitlab($, branch) : await github($, branch)
    if (!got) {
      const tool = host === 'gitlab' ? 'glab' : 'gh'
      await update($, problem, () => `Could not reach ${host === 'gitlab' ? 'GitLab' : 'GitHub'}. If it stays so, run \`${tool} auth status\`.`)
      // Another branch's pipeline must not stand in for this one's.
      if (before?.branch !== branch) {
        await update($, ci, () => ({ host, branch, request: null, run: null, checkedAt: at }))
        await update($, line, () => null)
      } else await update($, ci, c => (c ? { ...c, checkedAt: at } : c))
      return
    }
    const ref = refOf(host, got.request, branch)
    if (before?.branch === branch && before.run?.id === got.run?.id) ended($, ref, before.run?.status, got.run?.status)
    await update($, ci, () => ({ host, branch, ...got, checkedAt: at }))
    await update($, line, () => lineOf(ref, got.run))
    await update($, problem, () => '')

    const old = await read($, mine)
    if (isFull || old.some(r => isLive(r.status)) || at - (await read($, mineAt)) > WHILE_QUIET) {
      const next = await myRequests($, host)
      if (next) {
        for (const r of next) if (r.branch !== branch) ended($, refOf(host, r, r.branch), old.find(o => o.id === r.id)?.status, r.status)
        await update($, mine, () => next)
        await update($, mineAt, () => at)
      }
    }
  } finally {
    await update($, isLoading, () => false)
  }
}

async function refreshIfDue($: EngineInterface): Promise<void> {
  const c = await read($, ci)
  const isBusy = isLive(c?.run?.status) || (await read($, mine)).some(r => isLive(r.status))
  if ((await $.clock.now()) - (c?.checkedAt ?? 0) >= (isBusy ? WHILE_RUNNING : WHILE_QUIET)) await refresh($, false)
}

async function start($: EngineInterface): Promise<void> {
  await refresh($, true)
  // The tab joins the others by itself only where there is something to show.
  if ((await read($, ci))?.run || (await read($, mine)).length > 0) await $.ui.open({ id: PANE, title: 'Pipelines', backgroundColor: 'transparent' })
}

export const askAbout = (ref: string, run: Run, job: { name: string; url: string }): string =>
  `The "${job.name}" job failed in the pipeline for ${ref} (${job.url || run.url}). Read its log, find the cause, and tell me whether this branch caused it. Don't retry the job or push yet.`

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: 'pipelines', description: "Show or hide the branch's pipeline and your open MRs or PRs", immediate: true })
    // A reload can cut a look short; its flag must not block the next one.
    await update($, isLoading, () => false)
    // After the activity panel, so this tab opens behind it.
    $.clock.after(3000, () => void start($))
    $.clock.every(TICK, () => void refreshIfDue($))
    return started
  })

  on('command.run', { command: 'pipelines' }, async $ => {
    if ((await $.ui.panes()).some(p => p.id === PANE && p.isShown && p.isPlaced)) {
      await $.ui.close({ id: PANE })
      return { text: 'Pipelines closed.' }
    }
    await $.ui.open({ id: PANE, title: 'Pipelines', backgroundColor: 'transparent', focus: true })
    void refresh($, true)
    return { text: 'Pipelines opened.' }
  })

  // A push starts a pipeline within a few seconds; a branch change needs another one's.
  on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    const result = await next(e)
    if (result.deny === undefined && /\bgit\b[^;&|\n]*\s(push|checkout|switch)\b|\b(glab\s+(mr|ci)|gh\s+(pr|run|workflow))\s+(create|retry|run|rerun|merge|update|edit)\b/.test(e.command)) {
      $.clock.after(6000, () => void refresh($, true))
    }
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (e.surface === 'mobile') return next(e)
    const { Box, Text, Button, Link } = $.ui.resolve(e)
    const c = await read($, ci)
    const others = (await read($, mine)).filter(r => r.branch !== c?.branch)
    const note = await read($, problem)
    const busy = await read($, isLoading)
    const ref = c ? refOf(c.host, c.request, c.branch) : ''
    const jobs = c?.run?.jobs ?? []
    const shown = jobs.filter(j => j.status !== 'success' && j.status !== 'skipped' && j.status !== 'manual')
    const passed = jobs.filter(j => j.status === 'success')
    const waiting = jobs.filter(j => j.status === 'manual')

    return (
      <Box flexDirection="column" width={e.props.bodyColumns} paddingX={1} minHeight={e.props.scroll.bodyRows} backgroundColor="transparent">
        <Box justifyContent="space-between" gap={1}>
          <Box flexShrink={1}>
            <Text wrap="truncate-end">
              <Text color={C.next} bold>Pipelines</Text>
              <Text color={C.muted}>{c ? ` · ${c.host === 'gitlab' ? 'GitLab' : 'GitHub'}` : ''}</Text>
            </Text>
          </Box>
          <Button key="refresh" label={busy ? 'Checking…' : 'Refresh'} plain onPress={() => refresh($, true)} />
        </Box>
        {note !== '' && <Text color={C.warn} wrap="wrap">{note}</Text>}
        {!c && note === '' && <Text color={C.muted}>Looking…</Text>}

        {c && (
          <Box flexDirection="column" marginTop={1}>
            <Text wrap="truncate-end" color={C.heather} bold>⎇ {c.branch}</Text>
            {c.request ? (
              <Text wrap="wrap">
                <Link href={c.request.url} label={ref} /> {c.request.title}
                <Text color={C.muted}>{c.request.isDraft ? ' · draft' : ''}{c.request.note ? ` · ${c.request.note}` : ''}</Text>
              </Text>
            ) : (
              <Text color={C.muted}>No open {c.host === 'gitlab' ? 'MR' : 'PR'} for this branch.</Text>
            )}
          </Box>
        )}

        {c && !c.run && note === '' && <Text color={C.muted}>No pipeline has run for it.</Text>}
        {c?.run && (
          <Box flexDirection="column" marginTop={1}>
            <Text>
              <Text color={COLOR[c.run.status]} bold>{MARK[c.run.status]} {c.run.status}</Text>
              <Text color={C.muted}>  </Text>
              <Link href={c.run.url} label="open pipeline" />
            </Text>
            {shown.map((j, i) => (
              <Box key={`job-${i}`} justifyContent="space-between" gap={1}>
                <Box flexShrink={1}>
                  <Text wrap="truncate-end">
                    <Text color={COLOR[j.status]}>{MARK[j.status]} </Text>
                    {j.url ? <Link href={j.url} label={j.name} /> : j.name}
                    <Text color={C.muted}> {took(j.seconds)}</Text>
                  </Text>
                </Box>
                {j.status === 'failed' && <Button key={`ask-${i}`} label="Ask Claude" plain onPress={() => $.prompt.fill({ text: askAbout(ref, c.run!, j) })} />}
              </Box>
            ))}
            {passed.length > 0 && <Text color={C.muted} wrap="wrap">{MARK.success} {passed.length} passed: {passed.map(j => j.name).join(', ')}</Text>}
            {waiting.length > 0 && <Text color={C.muted} wrap="wrap">{MARK.manual} waiting to be started: {waiting.map(j => j.name).join(', ')}</Text>}
          </Box>
        )}

        {others.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text color={C.info} bold>Your other open {c?.host === 'github' ? 'PRs' : 'MRs'}</Text>
            {others.map(r => (
              <Text key={`mr-${r.id}`} wrap="truncate-end">
                <Text color={r.status ? COLOR[r.status] : C.muted}>{r.status ? MARK[r.status] : '·'} </Text>
                <Link href={r.url} label={refOf(c?.host ?? 'gitlab', r, r.branch)} />
                <Text color={C.muted}>{r.note ? ` ${r.note} ·` : ''}</Text> {r.title}
              </Text>
            ))}
          </Box>
        )}
      </Box>
    )
  })
}
