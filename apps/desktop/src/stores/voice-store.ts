import { create } from "zustand"
import type { LabDownloadProgress } from "@shared/lab"
import type { SpeechJobEvent, SpeechModelInfo, SpeechRecord, VoiceRecord } from "@shared/voice-gen"
import { speechApi } from "@/src/lib/speech-ipc"

/**
 * The Voice section's state: the model list, the voices, the history and the jobs in progress. The
 * engine lives in main; this store mirrors it through `voice:job` and `voice:download-progress`.
 */
export interface ActiveSpeechJob {
  jobId: string
  stage: SpeechJobEvent["stage"]
  /** The text being spoken, for the placeholder row. */
  text: string
}

interface VoiceState {
  models: SpeechModelInfo[]
  voices: VoiceRecord[]
  history: SpeechRecord[]
  loaded: boolean
  jobs: ActiveSpeechJob[]
  error: string | null
  /** The model the composer uses. */
  modelId: string | null
  /** The voice the composer uses (`default` = the model's own). */
  voice: string

  load: () => Promise<void>
  subscribe: () => () => void
  setModel: (id: string) => void
  setVoice: (name: string) => void
  startJob: (jobId: string, text: string) => void
  fail: (message: string) => void
  dismissError: () => void
}

/** The model to use: the person's choice if still installed, else the first installed, else the first. */
export function pickSpeechModel(models: SpeechModelInfo[], current: string | null): string | null {
  if (current && models.some((m) => m.spec.id === current && m.state === "installed")) return current
  return (models.find((m) => m.state === "installed") ?? models[0])?.spec.id ?? null
}

const MODEL_KEY = "orbit-voice-model"
const VOICE_KEY = "orbit-voice-voice"

/** Jobs whose end arrived before `startJob` (the event can beat the invoke's answer). */
const endedEarly = new Set<string>()

export const useVoiceStore = create<VoiceState>((set, get) => ({
  models: [],
  voices: [],
  history: [],
  loaded: false,
  jobs: [],
  error: null,
  modelId: localStorage.getItem(MODEL_KEY),
  voice: localStorage.getItem(VOICE_KEY) ?? "default",

  load: async () => {
    const [models, voices, history] = await Promise.all([speechApi.models(), speechApi.voices(), speechApi.history()])
    set((s) => ({
      models,
      voices,
      history,
      loaded: true,
      modelId: pickSpeechModel(models, s.modelId),
      // A voice that was deleted falls back to the model's own.
      voice: voices.some((v) => v.name === s.voice) ? s.voice : "default",
    }))
  },

  subscribe: () => {
    const stopJob = speechApi.onJob((event) => {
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
    })
    const stopDownload = speechApi.onDownloadProgress((p: LabDownloadProgress) => {
      set((s) => ({
        models: s.models.map((m) =>
          m.spec.id === p.modelId ? { ...m, state: p.done ? m.state : "downloading", receivedBytes: p.receivedBytes, error: p.error } : m,
        ),
      }))
      // A finished (or failed, or cancelled) download changes the state: ask main for the truth.
      if (p.done) void get().load()
    })
    return () => {
      stopJob()
      stopDownload()
    }
  },

  setModel: (id) => {
    localStorage.setItem(MODEL_KEY, id)
    set({ modelId: id })
  },
  setVoice: (name) => {
    localStorage.setItem(VOICE_KEY, name)
    set({ voice: name })
  },
  startJob: (jobId, text) =>
    set((s) => {
      // The job may already be finished by the time the invoke answers.
      if (endedEarly.delete(jobId)) return s
      return s.jobs.some((j) => j.jobId === jobId) ? s : { jobs: [...s.jobs, { jobId, stage: "queued", text }] }
    }),
  fail: (message) => set({ error: message }),
  dismissError: () => set({ error: null }),
}))
