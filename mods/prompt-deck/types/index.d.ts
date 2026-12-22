export type Ms = number
export type Git = {
  branch: string
  ahead: number
  behind: number
  hasUpstream: boolean
  staged: number
  unstaged: number
  untracked: number
  conflicts: number
} | null

declare module 'claude-code' {
  interface PluginState {
    'prompt-deck': {
      lastTurnAt: Ms
      now: Ms
      hint: string
      git: Git
      /** Tokens at which the session auto-compacts; null when the engine gives none. */
      compactAt: number | null
      /** How long the prompt cache lives after a request, in ms. */
      ttl: Ms
    }
  }
}
