import { create } from "zustand"
import type { SoundJobEvent, SoundRecord, SoundSetup } from "@shared/sound-gen"
import { soundApi } from "@/src/lib/sound-ipc"

/**
 * The Music & SFX section's state: the setup, the history and the jobs in progress. The runtime
 * lives in main; this store mirrors it through `sound:job`.
 */
export interface ActiveSoundJob {
  jobId: string
  stage: SoundJobEvent["stage"]
  /** The prompt being generated, for the placeholder row. */
  prompt: string
}

interface SoundState {
  setup: SoundSetup | null
  history: SoundRecord[]
  jobs: ActiveSoundJob[]
  loaded: boolean
  error: string | null

  load: () => Promise<void>
  subscribe: () => () => void
  setSetup: (setup: SoundSetup) => void
  startJob: (jobId: string, prompt: string) => void
  patchRecord: (record: SoundRecord) => void
  dropRecord: (id: string) => void
  fail: (message: string) => void
  dismissError: () => void
}

/** Jobs whose end arrived before `startJob` (the event can beat the invoke's answer). */
const endedEarly = new Set<string>()

export const useSoundStore = create<SoundState>((set) => ({
  setup: null,
  history: [],
  jobs: [],
  loaded: false,
  error: null,

  load: async () => {
    const [setup, history] = await Promise.all([soundApi.setup(), soundApi.history()])
    set({ setup, history: [...history].sort((a, b) => b.createdAt - a.createdAt), loaded: true })
  },

  subscribe: () =>
    soundApi.onJob((event) => {
      set((s) => {
        const known = s.jobs.find((j) => j.jobId === event.jobId)
        if (event.stage === "done" || event.stage === "cancelled" || event.stage === "error") {
          if (!known) endedEarly.add(event.jobId)
          return {
            jobs: s.jobs.filter((j) => j.jobId !== event.jobId),
            history: event.record ? [event.record, ...s.history.filter((r) => r.id !== event.record!.id)] : s.history,
            error: event.stage === "error" ? (event.error ?? "error") : s.error,
          }
        }
        if (!known) return s
        return { jobs: s.jobs.map((j) => (j.jobId === event.jobId ? { ...j, stage: event.stage } : j)) }
      })
    }),

  setSetup: (setup) => set({ setup }),

  startJob: (jobId, prompt) =>
    set((s) => {
      if (endedEarly.delete(jobId)) return s
      return { jobs: [...s.jobs, { jobId, stage: "queued", prompt }] }
    }),

  patchRecord: (record) => set((s) => ({ history: s.history.map((r) => (r.id === record.id ? record : r)) })),
  dropRecord: (id) => set((s) => ({ history: s.history.filter((r) => r.id !== id) })),
  fail: (message) => set({ error: message }),
  dismissError: () => set({ error: null }),
}))
