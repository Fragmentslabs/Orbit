import type { LabSectionId, LabSettings } from "@shared/lab"

/** The renderer's bridge to the Lab's own channels (`lab:*`): which sections are on. */
export const labApi = {
  settings: () => window.ipcRenderer.invoke("lab:settings") as Promise<LabSettings>,
  setActivated: (section: LabSectionId, activated: boolean) =>
    window.ipcRenderer.invoke("lab:set-activated", { section, activated }) as Promise<LabSettings>,
  onSettings: (listener: (settings: LabSettings) => void) => {
    const wrapper = window.ipcRenderer.on("lab:settings", (payload) => listener(payload as LabSettings))
    return () => window.ipcRenderer.off("lab:settings", wrapper)
  },
}
