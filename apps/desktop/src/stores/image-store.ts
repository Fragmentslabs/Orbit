import { create } from "zustand"
import type {
  ImageDownloadProgress,
  ImageJobEvent,
  ImageModelInfo,
  ImageRecord,
} from "@shared/image-gen"
import { imageApi } from "@/src/lib/image-ipc"
import type { PromptStrength, ReferenceRole, ReferenceStrength } from "@/src/lib/image-edit"

/**
 * The Images page's state: the model list, the history and the job in progress. The engine
 * lives in main; this store mirrors it through `image:job` and `image:download-progress`.
 */
export interface ActiveJob {
  jobId: string
  kind: "generate" | "upscale"
  stage: ImageJobEvent["stage"]
  completed?: number
  total?: number
  /** What the job is about, for the placeholder card. */
  prompt: string
}

interface ImageState {
  models: ImageModelInfo[]
  problems: string[]
  history: ImageRecord[]
  loaded: boolean
  jobs: ActiveJob[]
  /** Last error to show (a failed job or a refused request); cleared by `dismissError`. */
  error: string | null
  /** The generator the composer uses. */
  generatorId: string | null
  upscalerId: string | null
  /** Pictures attached to the composer: the first is edited, the others are references. */
  attached: string[]
  /** The assistant that rewrites prompts with the chat model; remembered between sessions. */
  improve: boolean
  /** The chat model that writes the prompts; null = the one selected for the chat. */
  writer: { providerId: string; modelId: string } | null
  styleId: string | null
  /** What each attached picture is for (character, environment...); missing = plain reference. */
  roles: Record<string, ReferenceRole>
  referenceStrength: ReferenceStrength
  promptStrength: PromptStrength
  /** Make the pictures of one request differ from each other. */
  variety: boolean
  /** Steps per picture: a draft, the model's own, or a detailed one. Remembered between sessions. */
  /** Steps the person chose, per model id; a model without an entry uses its own default. */
  stepsByModel: Record<string, number>

  load: () => Promise<void>
  subscribe: () => () => void
  setGenerator: (id: string) => void
  setUpscaler: (id: string) => void
  attach: (id: string, max: number) => void
  detach: (id: string) => void
  clearAttached: () => void
  setImprove: (on: boolean) => void
  setWriter: (model: { providerId: string; modelId: string } | null) => void
  setRole: (id: string, role: ReferenceRole) => void
  setReferenceStrength: (level: ReferenceStrength) => void
  setPromptStrength: (level: PromptStrength) => void
  setSteps: (modelId: string, steps: number) => void
  setVariety: (on: boolean) => void
  setStyle: (id: string | null) => void
  startJob: (jobId: string, kind: ActiveJob["kind"], prompt: string) => void
  fail: (message: string) => void
  dismissError: () => void
}

/** The id to use for a kind: the person's choice if still valid, else the first installed. */
export function pickModel(models: ImageModelInfo[], kind: "generator" | "upscaler", current: string | null): string | null {
  const usable = models.filter((m) => m.spec.kind === kind)
  if (current && usable.some((m) => m.spec.id === current)) return current
  return (usable.find((m) => m.state === "installed") ?? usable[0])?.spec.id ?? null
}

const IMPROVE_KEY = "orbit-image-improve-prompt"
const WRITER_KEY = "orbit-image-prompt-writer"
const VARIETY_KEY = "orbit-image-variety"
const STEPS_KEY = "orbit-image-steps"

function readSteps(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(STEPS_KEY) ?? "{}") as Record<string, unknown>
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "number" && Number.isFinite(v)) as [string, number][])
  } catch {
    return {}
  }
}

function readWriter(): ImageState["writer"] {
  try {
    const raw = localStorage.getItem(WRITER_KEY)
    const value = raw ? (JSON.parse(raw) as { providerId?: unknown; modelId?: unknown }) : null
    return value && typeof value.providerId === "string" && typeof value.modelId === "string"
      ? { providerId: value.providerId, modelId: value.modelId }
      : null
  } catch {
    return null
  }
}

/** Jobs whose end arrived before `startJob` (the event can beat the invoke's answer). */
const endedEarly = new Set<string>()

export const useImageStore = create<ImageState>((set, get) => ({
  models: [],
  problems: [],
  history: [],
  loaded: false,
  jobs: [],
  error: null,
  generatorId: null,
  upscalerId: null,
  attached: [],
  improve: localStorage.getItem(IMPROVE_KEY) === "1",
  writer: readWriter(),
  styleId: null,
  roles: {},
  referenceStrength: "balanced",
  promptStrength: "balanced",
  variety: localStorage.getItem(VARIETY_KEY) !== "0",
  stepsByModel: readSteps(),

  load: async () => {
    const [{ models, problems }, history] = await Promise.all([imageApi.models(), imageApi.history()])
    set((s) => ({
      models,
      problems,
      history,
      loaded: true,
      generatorId: pickModel(models, "generator", s.generatorId),
      upscalerId: pickModel(models, "upscaler", s.upscalerId),
    }))
  },

  subscribe: () => {
    const stopJob = imageApi.onJob((event) => {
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
        return {
          jobs: s.jobs.map((j) =>
            j.jobId === event.jobId ? { ...j, stage: event.stage, completed: event.completed, total: event.total } : j,
          ),
        }
      })
    })
    const stopDownload = imageApi.onDownloadProgress((p: ImageDownloadProgress) => {
      set((s) => ({
        models: s.models.map((m) =>
          m.spec.id === p.modelId
            ? { ...m, state: p.done ? m.state : "downloading", receivedBytes: p.receivedBytes, error: p.error }
            : m,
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

  setGenerator: (id) => set({ generatorId: id }),
  setUpscaler: (id) => set({ upscalerId: id }),
  attach: (id, max) =>
    set((s) => (s.attached.includes(id) ? s : { attached: [...s.attached, id].slice(-Math.max(1, max)) })),
  detach: (id) =>
    set((s) => {
      const { [id]: _gone, ...roles } = s.roles
      return { attached: s.attached.filter((a) => a !== id), roles }
    }),
  clearAttached: () => set({ attached: [], roles: {} }),
  setImprove: (on) => {
    localStorage.setItem(IMPROVE_KEY, on ? "1" : "0")
    set({ improve: on })
  },
  setWriter: (model) => {
    if (model) localStorage.setItem(WRITER_KEY, JSON.stringify(model))
    else localStorage.removeItem(WRITER_KEY)
    set({ writer: model })
  },
  setRole: (id, role) => set((s) => ({ roles: { ...s.roles, [id]: role } })),
  setReferenceStrength: (level) => set({ referenceStrength: level }),
  setPromptStrength: (level) => set({ promptStrength: level }),
  setSteps: (modelId, steps) =>
    set((s) => {
      const next = { ...s.stepsByModel, [modelId]: steps }
      localStorage.setItem(STEPS_KEY, JSON.stringify(next))
      return { stepsByModel: next }
    }),
  setVariety: (on) => {
    localStorage.setItem(VARIETY_KEY, on ? "1" : "0")
    set({ variety: on })
  },
  setStyle: (id) => set({ styleId: id }),
  startJob: (jobId, kind, prompt) =>
    set((s) =>
      // The job may already be finished by the time the invoke answers.
      s.jobs.some((j) => j.jobId === jobId) || endedEarly.delete(jobId) ? s : { jobs: [...s.jobs, { jobId, kind, stage: "queued", prompt }] },
    ),
  fail: (message) => set({ error: message }),
  dismissError: () => set({ error: null }),
}))
