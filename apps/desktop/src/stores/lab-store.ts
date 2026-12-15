import { create } from "zustand"
import { DEFAULT_LAB_SETTINGS, type LabSectionId, type LabSettings } from "@shared/lab"
import { labApi } from "@/src/lib/lab-ipc"

/** The Lab around its sections: which are on, which one is showing. */
interface LabState {
  settings: LabSettings
  loaded: boolean
  /** The section on screen; remembered between sessions. */
  section: LabSectionId
  load: () => Promise<void>
  subscribe: () => () => void
  setSection: (section: LabSectionId) => void
  activate: (section: LabSectionId) => Promise<void>
  deactivate: (section: LabSectionId) => Promise<void>
}

const SECTION_KEY = "orbit-lab-section"

function readSection(): LabSectionId {
  const stored = localStorage.getItem(SECTION_KEY)
  return stored === "voice" || stored === "sounds" ? stored : "image"
}

export const useLabStore = create<LabState>((set) => ({
  settings: DEFAULT_LAB_SETTINGS,
  loaded: false,
  section: readSection(),

  load: async () => set({ settings: await labApi.settings(), loaded: true }),
  subscribe: () => labApi.onSettings((settings) => set({ settings, loaded: true })),
  setSection: (section) => {
    localStorage.setItem(SECTION_KEY, section)
    set({ section })
  },
  activate: async (section) => set({ settings: await labApi.setActivated(section, true) }),
  deactivate: async (section) => set({ settings: await labApi.setActivated(section, false) }),
}))
