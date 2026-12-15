import { create } from "zustand"
import type { BackgroundTaskInfo } from "@shared/chat"

/**
 * Background tasks per conversation, as the main process last published them. The list always
 * arrives whole (running tasks and the recent ended ones), so applying it is a replacement.
 */
interface BackgroundStore {
  tasks: Record<string, BackgroundTaskInfo[]>
  apply: (sessionId: string, tasks: BackgroundTaskInfo[]) => void
  /** Reads what the main process has now — after a reload, or when a chat is opened. */
  load: (sessionId: string) => Promise<void>
  cancel: (id: string) => Promise<void>
  dismiss: (id: string) => Promise<void>
}

export const useBackgroundStore = create<BackgroundStore>((set, get) => ({
  tasks: {},

  apply: (sessionId, tasks) =>
    set((state) => {
      // An empty list for a conversation with nothing stored is not a change: no re-render.
      if (tasks.length === 0 && !state.tasks[sessionId]) return state
      return { tasks: { ...state.tasks, [sessionId]: tasks } }
    }),

  load: async (sessionId) => {
    const tasks = (await window.ipcRenderer.invoke("background:list", sessionId)) as BackgroundTaskInfo[]
    get().apply(sessionId, tasks)
  },

  cancel: async (id) => {
    await window.ipcRenderer.invoke("background:cancel", id)
  },

  dismiss: async (id) => {
    await window.ipcRenderer.invoke("background:dismiss", id)
  },
}))
