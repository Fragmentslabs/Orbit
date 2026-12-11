import { create } from "zustand"
import { DESIGN_PRESENCE_TTL_MS, type DesignPresence, type PresenceElement } from "@shared/design-remote"

/**
 * Who else has artboards of an open design canvas selected, by canvas and by machine.
 *
 * A machine repeats its selection while it holds one (heartbeat) and sends an empty one when it
 * lets go; one that goes silent (closed the app, lost the network) is forgotten after the TTL.
 */
export interface PresenceEntry {
  name: string
  files: string[]
  element?: PresenceElement
  at: number
}

interface DesignPresenceState {
  byDesign: Record<string, Record<string, PresenceEntry> | undefined>
  apply: (presence: DesignPresence, now?: number) => void
  /** Forgets the machines whose heartbeat stopped. Returns the same state when nothing expired. */
  prune: (now?: number) => void
}

export const useDesignPresence = create<DesignPresenceState>((set) => ({
  byDesign: {},

  apply: (presence, now = Date.now()) =>
    set((state) => {
      const current = state.byDesign[presence.id] ?? {}
      const next = { ...current }
      if (presence.files.length === 0) delete next[presence.from]
      else next[presence.from] = { name: presence.name, files: presence.files, element: presence.element, at: now }
      const byDesign = { ...state.byDesign }
      if (Object.keys(next).length === 0) delete byDesign[presence.id]
      else byDesign[presence.id] = next
      return { byDesign }
    }),

  prune: (now = Date.now()) =>
    set((state) => {
      let changed = false
      const byDesign: DesignPresenceState["byDesign"] = {}
      for (const [id, machines] of Object.entries(state.byDesign)) {
        const alive = Object.fromEntries(Object.entries(machines ?? {}).filter(([, entry]) => now - entry.at < DESIGN_PRESENCE_TTL_MS))
        if (Object.keys(alive).length !== Object.keys(machines ?? {}).length) changed = true
        if (Object.keys(alive).length > 0) byDesign[id] = alive
      }
      return changed ? { byDesign } : state
    }),
}))

/** A steady colour for a machine, from its name: the same one on every screen. */
export function presenceColor(name: string): string {
  let hash = 0
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  return `hsl(${hash % 360} 78% 58%)`
}
