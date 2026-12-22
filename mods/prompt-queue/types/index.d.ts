export type QueueItem = {
  id: number
  text: string
}

declare module 'claude-code' {
  interface PluginState {
    'prompt-queue': {
      /** What waits, first to go first; the project's store holds the same list. */
      items: QueueItem[]
      /** The project the queue belongs to: its git root, else the folder. */
      project: string
      /** Id of the item being changed in place. */
      editing: number | null
      /** Ids the person sent while Claude was working: they go when the turn ends. */
      armed: number[]
      /** Whether the next item goes by itself each time Claude finishes. */
      isAuto: boolean
      isWorking: boolean
    }
  }
}
