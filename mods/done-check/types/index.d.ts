/** What was checked since the last source edit. */
export type Proof = {
  /** The branch it is about; another branch starts over. */
  branch: string
  /** Source files with uncommitted changes, and the hash of each. */
  dirty: Record<string, string>
  /** Source files edited in this session. */
  touched: string[]
  /** Goes up with every source edit. */
  revision: number
  /** Spec files or folders run; `*` for the whole suite. */
  specs: string[]
  hasFailures: boolean
  isLive: boolean
  isSwagger: boolean
  /** The revisions Claude was already told about, at the end of a turn and at an MR. */
  toldAtStop: number
  toldAtRequest: number
}

declare module 'claude-code' {
  interface PluginState {
    'done-check': { proof: Proof | null }
  }
}
