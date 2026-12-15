import { create } from "zustand"
import type { ComputerShot } from "@shared/computer"
import { computerApi } from "@/src/lib/ipc"

/**
 * The screenshots of a computer-control run, kept per conversation in renderer memory only.
 *
 * The main process keeps just the LAST screenshot and forgets it when the control ends; the inline
 * card needs the sequence (a filmstrip of what the agent saw). Nothing here is written to disk:
 * a reload or a dismissed card drops the images, so temporary screenshots never fill the storage.
 */

/** How many screenshots a run keeps; the oldest leave first. */
export const MAX_SHOTS = 12

export interface ComputerRun {
  /** Start of the continuous control this run belongs to; a different one starts a new run. */
  startedAt: number
  shots: ComputerShot[]
}

/** Adds a screenshot to a run: the same image with a new marker replaces the last one instead of repeating it. */
export function appendShot(shots: ComputerShot[], shot: ComputerShot): ComputerShot[] {
  const last = shots.at(-1)
  if (last && last.at === shot.at) return shots
  const next = last && last.dataUrl === shot.dataUrl ? [...shots.slice(0, -1), shot] : [...shots, shot]
  return next.length > MAX_SHOTS ? next.slice(next.length - MAX_SHOTS) : next
}

interface ComputerShotsState {
  runs: Record<string, ComputerRun>
  /** A screenshot arrived; `startedAt` is the start of the control it came from. */
  add: (sessionId: string, startedAt: number, shot: ComputerShot) => void
  /** The control of the conversation began again: the previous run goes away. */
  begin: (sessionId: string, startedAt: number) => void
  dismiss: (sessionId: string) => void
}

export const useComputerShotsStore = create<ComputerShotsState>((set) => ({
  runs: {},
  begin: (sessionId, startedAt) =>
    set((state) => {
      if (state.runs[sessionId]?.startedAt === startedAt) return state
      return { runs: { ...state.runs, [sessionId]: { startedAt, shots: [] } } }
    }),
  add: (sessionId, startedAt, shot) =>
    set((state) => {
      const current = state.runs[sessionId]
      const base = current && current.startedAt === startedAt ? current.shots : []
      const shots = appendShot(base, shot)
      if (current && shots === current.shots) return state
      return { runs: { ...state.runs, [sessionId]: { startedAt, shots } } }
    }),
  dismiss: (sessionId) =>
    set((state) => {
      if (!state.runs[sessionId]) return state
      const { [sessionId]: _gone, ...rest } = state.runs
      return { runs: rest }
    }),
}))

let collecting = false

/** Starts listening to the main process once; the card calls it on mount. */
export function ensureComputerShotCollector(): void {
  if (collecting || typeof window === "undefined" || !window.ipcRenderer) return
  collecting = true
  const startedAt = new Map<string, number>()
  void computerApi.activity().then((list) => {
    for (const item of list) {
      startedAt.set(item.sessionId, item.startedAt)
      useComputerShotsStore.getState().begin(item.sessionId, item.startedAt)
    }
  })
  computerApi.onEvent((event) => {
    if (event.type === "active") {
      startedAt.set(event.activity.sessionId, event.activity.startedAt)
      useComputerShotsStore.getState().begin(event.activity.sessionId, event.activity.startedAt)
    } else if (event.type === "shot") {
      const { sessionId } = event
      void computerApi.shot(sessionId).then((shot) => {
        if (!shot) return
        useComputerShotsStore.getState().add(sessionId, startedAt.get(sessionId) ?? 0, shot)
      })
    }
  })
}
