import { create } from "zustand"
import type {
  NewRoutineInput,
  Routine,
  RoutineEvent,
  RoutineRun,
  ScriptActivity,
  WebhookActivity,
} from "@shared/routines"
import { DEFAULT_ROUTINES, LEGACY_DEFAULT_ROUTINE_IDS } from "@shared/routines-default"
import { getActivePeer } from "@/src/lib/env-source"
import { routinesApi } from "@/src/lib/ipc"
import { useProviderStore } from "@/src/stores/provider-store"
import { useSessionStore } from "@/src/stores/session-store"

/**
 * Routine state in the renderer.
 *
 * The main process owns the truth: every mutation goes through IPC and comes
 * back as `routines:event` — including the ones the scheduler fires on its own
 * (execution starting, finishing, `lastRun` moving). Like the pipeline-store,
 * there is no optimistic execution update.
 *
 * The EXECUTIONS shown in the panel are derived from the sessions
 * (`sessions.filter(s => s.routineId === id)`): `runs` keeps only the metrics,
 * keyed by sessionId. A single source of truth — deleting the chat in the
 * sidebar makes the run disappear from the list with no "deleted" state left
 * hanging.
 */

interface RoutinesState {
  routines: Routine[]
  runs: RoutineRun[]
  /** Check log of the routines woken by a script, by routine id. */
  activity: Record<string, ScriptActivity>
  /** Latest webhook calls per routine, kept live by the main process. */
  webhookActivity: Record<string, WebhookActivity>
  loaded: boolean
  /** The routine open in the page's screen (null = the list). */
  openId: string | null
  /** The information panel open beside the routine's chat (the header's info button). */
  detailsOpen: boolean
  /** Which tab the panel shows: "config" is where "Edit" lands. */
  detailsTab: "runs" | "config"

  open: (id: string | null) => void
  /** Opens the routine with the panel already on its settings tab (the list's "Edit"). */
  openSettings: (id: string) => void
  setDetailsTab: (tab: "runs" | "config") => void
  toggleDetails: () => void
  load: () => Promise<void>
  applyEvent: (event: RoutineEvent) => void

  create: (input: NewRoutineInput) => Promise<Routine>
  update: (id: string, patch: Partial<Routine>) => Promise<void>
  remove: (id: string) => Promise<void>
  /** The person approves the current version of one of a routine's scripts. */
  approveScript: (routineId: string, scriptId: string) => Promise<void>
  removeScript: (routineId: string, scriptId: string) => Promise<void>
  runNow: (id: string) => Promise<string | null>
  /** Discards metrics of executions whose chat no longer exists. */
  prune: (liveSessionIds: string[]) => Promise<void>

  runsOf: (routineId: string) => RoutineRun[]
  runOfSession: (sessionId: string) => RoutineRun | undefined
  isRunning: (routineId: string) => boolean
}

/** STABLE empty array: `?? []` in a zustand selector turns into a render loop. */
export const EMPTY_RUNS: RoutineRun[] = []

/** Presets already seeded — by id, so the user can delete them without them coming back. */
const SEEDED_KEY = "orbit-routines-defaults-seeded"

function seeded(): string[] {
  try {
    const raw = localStorage.getItem(SEEDED_KEY)
    return raw ? (JSON.parse(raw) as string[]) : []
  } catch {
    return []
  }
}

/**
 * Creates the maintenance routines that ship with the product, DISABLED.
 *
 * It only runs once a model is selected: `Routine.model` is required, and
 * seeding with an invented model would leave a routine that breaks on first
 * use. With no model, it tries again on the next load.
 *
 * The record of what has been seeded is by id and lives in localStorage:
 * whoever deletes a preset does not see it come back on the next boot.
 */
let seeding: Promise<void> | null = null

/** One seeding at a time: switching environment reloads the store while a seeding may be in flight. */
function seedDefaultRoutines(): Promise<void> {
  seeding ??= seedPresets().finally(() => {
    seeding = null
  })
  return seeding
}

async function seedPresets(): Promise<void> {
  const done = new Set(seeded().map((id) => LEGACY_DEFAULT_ROUTINE_IDS[id] ?? id))
  const pending = DEFAULT_ROUTINES.filter((r) => !done.has(r.id))
  if (pending.length === 0) return

  const model = useProviderStore.getState().selectedModel
  if (!model) return

  for (const preset of pending) {
    try {
      await useRoutinesStore.getState().create({
        title: preset.title,
        prompt: preset.prompt,
        schedule: preset.schedule,
        model: { providerId: model.providerId, modelId: model.modelId },
        modes: preset.modes,
        // Both presets work only on chats and memories — no working folders.
        folders: [],
        active: false,
      })
      done.add(preset.id)
      // Recorded as soon as it exists, so nothing that reads the record later creates it again.
      localStorage.setItem(SEEDED_KEY, JSON.stringify([...done]))
    } catch (err) {
      // A failed seeding can never take the routines screen down.
      console.error("[routines] preset could not be created:", preset.id, err)
    }
  }
}

export const useRoutinesStore = create<RoutinesState>((set, get) => ({
  routines: [],
  runs: [],
  activity: {},
  webhookActivity: {},
  loaded: false,
  openId: null,
  detailsOpen: false,
  detailsTab: "runs",

  // Leaving the screen (id null) closes the panel too: the next routine opens with the chat
  // whole, like a fragment does.
  open: (id) => set({ openId: id, detailsOpen: false, detailsTab: "runs" }),
  openSettings: (id) => set({ openId: id, detailsOpen: true, detailsTab: "config" }),
  setDetailsTab: (detailsTab) => set({ detailsTab }),
  toggleDetails: () => set((state) => ({ detailsOpen: !state.detailsOpen })),

  load: async () => {
    const peer = getActivePeer()
    const data = await routinesApi.load()
    // The environment moved on while this was in flight: it belongs to a machine no longer shown.
    if (getActivePeer() !== peer) return
    set({
      routines: data.routines,
      runs: data.runs,
      activity: Object.fromEntries(data.activities.map((a) => [a.routineId, a])),
      loaded: true,
    })
    // The presets are this machine's own housekeeping: never seed them onto another desktop.
    if (!peer) await seedDefaultRoutines()
  },

  applyEvent: (event) => {
    switch (event.type) {
      case "routines":
        set({ routines: event.routines })
        break
      case "routine":
        set((state) => {
          const exists = state.routines.some((r) => r.id === event.routine.id)
          return {
            routines: exists
              ? state.routines.map((r) => (r.id === event.routine.id ? event.routine : r))
              : [...state.routines, event.routine],
          }
        })
        break
      case "routine-removed":
        set((state) => ({
          routines: state.routines.filter((r) => r.id !== event.id),
          runs: state.runs.filter((r) => r.routineId !== event.id),
          openId: state.openId === event.id ? null : state.openId,
        }))
        break
      case "script-activity":
        set((state) => ({ activity: { ...state.activity, [event.activity.routineId]: event.activity } }))
        break
      case "webhook-activity":
        set((state) => ({ webhookActivity: { ...state.webhookActivity, [event.activity.routineId]: event.activity } }))
        break
      case "run":
        set((state) => {
          const exists = state.runs.some((r) => r.sessionId === event.run.sessionId)
          return {
            runs: exists
              ? state.runs.map((r) => (r.sessionId === event.run.sessionId ? event.run : r))
              : [...state.runs, event.run],
          }
        })
        break
    }
  },

  create: async (input) => {
    const routine = await routinesApi.create(input)
    set((state) => ({
      routines: state.routines.some((r) => r.id === routine.id)
        ? state.routines
        : [...state.routines, routine],
    }))
    return routine
  },

  update: async (id, patch) => {
    await routinesApi.update(id, patch)
  },

  approveScript: async (routineId, scriptId) => {
    // The routine comes back through the event; nothing to patch here.
    await routinesApi.approveScript(routineId, scriptId)
  },

  removeScript: async (routineId, scriptId) => {
    await routinesApi.removeScript(routineId, scriptId)
  },

  remove: async (id) => {
    // Deleting the routine also deletes the chats of its executions. The real
    // cascade (abort stream, storage, prefs, panel browser) is the
    // session-store's deleteSession — the main process only handles the routine
    // record and the metrics.
    const sessions = useSessionStore
      .getState()
      .sessions.filter((s) => s.routineId === id)
      .map((s) => s.id)
    for (const sessionId of sessions) {
      await useSessionStore.getState().deleteSession(sessionId)
    }
    await routinesApi.remove(id)
    set((state) => ({
      routines: state.routines.filter((r) => r.id !== id),
      runs: state.runs.filter((r) => r.routineId !== id),
    }))
  },

  runNow: (id) => routinesApi.runNow(id),


  prune: async (liveSessionIds) => {
    const live = new Set(liveSessionIds)
    const orphans = get().runs.filter((r) => r.status !== "running" && !live.has(r.sessionId))
    if (orphans.length === 0) return
    await routinesApi.pruneRuns(liveSessionIds)
    set((state) => ({
      runs: state.runs.filter((r) => r.status === "running" || live.has(r.sessionId)),
    }))
  },

  runsOf: (routineId) => get().runs.filter((r) => r.routineId === routineId),
  runOfSession: (sessionId) => get().runs.find((r) => r.sessionId === sessionId),
  isRunning: (routineId) => get().runs.some((r) => r.routineId === routineId && r.status === "running"),
}))
