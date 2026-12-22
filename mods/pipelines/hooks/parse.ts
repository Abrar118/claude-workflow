import type { Job, Line, Request, Run, Status } from '../types'

type Json = Record<string, unknown>
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const record = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null)
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => record(x) !== null) : [])

export const json = (s: string): unknown => {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

export const hostOf = (remote: string): 'gitlab' | 'github' | null => (/github\./i.test(remote) ? 'github' : /gitlab/i.test(remote) ? 'gitlab' : null)

// Both hosts' words for a job or run, as one set.
export const statusOf = (word: string): Status => {
  const w = word.toLowerCase()
  if (/^(success|neutral)$/.test(w)) return 'success'
  if (/^(failed|failure|error|timed_out|startup_failure|action_required)$/.test(w)) return 'failed'
  if (/^(running|in_progress)$/.test(w)) return 'running'
  if (/^(canceled|cancelled|canceling|stale)$/.test(w)) return 'canceled'
  if (w === 'skipped') return 'skipped'
  if (w === 'manual') return 'manual'
  return 'pending'
}

const RANK: Record<Status, number> = { failed: 0, running: 1, pending: 2, manual: 3, canceled: 4, skipped: 5, success: 6 }
export const byUrgency = (jobs: Job[]): Job[] => [...jobs].sort((a, b) => RANK[a.status] - RANK[b.status] || a.name.localeCompare(b.name))

const MERGE_NOTE: Record<string, string> = {
  mergeable: 'ready to merge',
  not_approved: 'needs approval',
  requested_changes: 'changes requested',
  discussions_not_resolved: 'open threads',
  conflict: 'has conflicts',
  need_rebase: 'needs a rebase',
  ci_must_pass: 'pipeline must pass',
  ci_still_running: 'pipeline running',
}

export const gitlabRequest = (v: unknown): Request | null => {
  const m = record(v)
  if (!m || typeof m.iid !== 'number') return null
  const run = record(m.head_pipeline)
  return {
    id: m.iid,
    title: text(m.title).replace(/^Draft:\s*/i, ''),
    url: text(m.web_url),
    branch: text(m.source_branch),
    isDraft: m.draft === true,
    note: MERGE_NOTE[text(m.detailed_merge_status)] ?? '',
    status: run ? statusOf(text(run.status)) : null,
  }
}

export const gitlabRun = (v: unknown, jobs: unknown): Run | null => {
  const p = record(v)
  if (!p || typeof p.id !== 'number') return null
  return {
    id: String(p.id),
    status: statusOf(text(p.status)),
    url: text(p.web_url),
    jobs: byUrgency(
      list(jobs).map(j => ({
        name: text(j.name),
        // A job allowed to fail does not fail the pipeline.
        status: statusOf(text(j.status)) === 'failed' && j.allow_failure === true ? 'skipped' : statusOf(text(j.status)),
        url: text(j.web_url),
        seconds: Math.round(Number(j.duration) || 0),
      })),
    ),
  }
}

const seconds = (from: unknown, to: unknown): number => {
  const s = (Date.parse(text(to)) - Date.parse(text(from))) / 1000
  return s > 0 && s < 1e6 ? Math.round(s) : 0
}

// A GitHub check: a CheckRun (status, then conclusion) or an older StatusContext (state).
const githubJobs = (v: unknown): Job[] =>
  list(v).map(j => ({
    name: text(j.name) || text(j.context),
    status: statusOf(text(j.conclusion) || text(j.state) || text(j.status)),
    url: text(j.detailsUrl) || text(j.targetUrl) || text(j.url),
    seconds: seconds(j.startedAt, j.completedAt),
  }))

export const overall = (jobs: Job[]): Status | null => {
  if (jobs.length === 0) return null
  const has = (s: Status) => jobs.some(j => j.status === s)
  return has('running') || has('pending') ? 'running' : has('failed') ? 'failed' : has('canceled') ? 'canceled' : 'success'
}

export const githubRequest = (v: unknown): { request: Request; run: Run | null } | null => {
  const p = record(v)
  if (!p || typeof p.number !== 'number' || (p.state !== undefined && p.state !== 'OPEN')) return null
  const jobs = byUrgency(githubJobs(p.statusCheckRollup))
  const status = overall(jobs)
  const review = text(p.reviewDecision).toLowerCase().replace(/_/g, ' ')
  const url = text(p.url)
  return {
    request: { id: p.number, title: text(p.title), url, branch: text(p.headRefName), isDraft: p.isDraft === true, note: review, status },
    run: status ? { id: `pr-${p.number}-${text(p.headRefOid)}`, status, url: `${url}/checks`, jobs } : null,
  }
}

export const githubRun = (v: unknown): Run | null => {
  const r = record(v)
  if (!r || typeof r.databaseId !== 'number') return null
  return { id: String(r.databaseId), status: statusOf(text(r.conclusion) || text(r.status)), url: text(r.url), jobs: byUrgency(githubJobs(r.jobs)) }
}

export const isLive = (s: Status | null | undefined): boolean => s === 'running' || s === 'pending'

export const lineOf = (ref: string, run: Run | null): Line => {
  if (!run) return null
  const n = (s: Status) => run.jobs.filter(j => j.status === s).length
  const counted = run.jobs.filter(j => !['manual', 'skipped', 'canceled'].includes(j.status)).length
  const jobs = { ok: n('success'), bad: n('failed'), busy: n('running'), wait: n('pending') }
  if (run.status === 'failed') return { ref, jobs, tone: 'bad', text: n('failed') ? `pipeline failed (${n('failed')} job${n('failed') === 1 ? '' : 's'})` : 'pipeline failed' }
  if (isLive(run.status)) return { ref, jobs, tone: n('failed') ? 'bad' : 'busy', text: `pipeline running ${n('success')}/${counted}${n('failed') ? `, ${n('failed')} failed` : ''}` }
  if (run.status === 'success') return { ref, jobs, tone: 'ok', text: 'pipeline passed' }
  return { ref, jobs, tone: 'idle', text: `pipeline ${run.status}` }
}
