export type Host = 'gitlab' | 'github'
export type Status = 'success' | 'failed' | 'running' | 'pending' | 'manual' | 'canceled' | 'skipped'

export type Job = { name: string; status: Status; url: string; /** Seconds it took; 0 when not known. */ seconds: number }

export type Request = {
  id: number
  title: string
  url: string
  branch: string
  isDraft: boolean
  /** What stands between it and a merge, in words; empty when nothing was said. */
  note: string
  /** Its pipeline; null when it has none. */
  status: Status | null
}

export type Run = { id: string; status: Status; url: string; jobs: Job[] }

export type Ci = {
  host: Host
  branch: string
  request: Request | null
  run: Run | null
  checkedAt: number
}

/** One line about the branch's pipeline, for other mods to show. */
export type Line = { ref: string; text: string; tone: 'ok' | 'bad' | 'busy' | 'idle'; /** Jobs by state, for a bar; those skipped or waiting for a person are left out. */ jobs: { ok: number; bad: number; busy: number; wait: number } } | null

declare module 'claude-code' {
  interface PluginState {
    pipelines: {
      ci: Ci | null
      /** Your other open merge or pull requests in this project. */
      mine: Request[]
      mineAt: number
      line: Line
      /** Why the last look failed; empty when it did not. */
      problem: string
      isLoading: boolean
    }
  }
}
