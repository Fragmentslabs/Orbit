import type {
  GenerateSoundRequest,
  SoundEngineStatusInfo,
  SoundJobEvent,
  SoundRecord,
  SoundSetup,
  SoundVariant,
} from "@shared/sound-gen"

/** The renderer's bridge to the Music & SFX channels (`sound:*`). */
export const soundApi = {
  setup: () => window.ipcRenderer.invoke("sound:setup") as Promise<SoundSetup>,
  pickBinary: () => window.ipcRenderer.invoke("sound:pick-binary") as Promise<SoundSetup>,
  pickModelsDir: () => window.ipcRenderer.invoke("sound:pick-models-dir") as Promise<SoundSetup>,
  setVariant: (variant: SoundVariant) => window.ipcRenderer.invoke("sound:set-variant", { variant }) as Promise<SoundSetup>,
  generate: (request: GenerateSoundRequest) => window.ipcRenderer.invoke("sound:generate", request) as Promise<{ jobId: string }>,
  cancel: (jobId: string) => window.ipcRenderer.invoke("sound:cancel", { jobId }) as Promise<boolean>,
  history: () => window.ipcRenderer.invoke("sound:history") as Promise<SoundRecord[]>,
  read: (id: string) => window.ipcRenderer.invoke("sound:read", { id }) as Promise<Uint8Array>,
  favorite: (id: string, favorite: boolean) => window.ipcRenderer.invoke("sound:favorite", { id, favorite }) as Promise<SoundRecord | undefined>,
  remove: (id: string) => window.ipcRenderer.invoke("sound:delete", { id }) as Promise<void>,
  status: () => window.ipcRenderer.invoke("sound:status") as Promise<SoundEngineStatusInfo>,
  stop: () => window.ipcRenderer.invoke("sound:stop") as Promise<void>,
  onJob: (listener: (event: SoundJobEvent) => void) => {
    const wrapper = window.ipcRenderer.on("sound:job", (payload) => listener(payload as SoundJobEvent))
    return () => window.ipcRenderer.off("sound:job", wrapper)
  },
}

/** The error code the main process put in front of the message (`"setup: ..."`), if any. */
export function soundErrorCode(err: unknown): string | null {
  const message = err instanceof Error ? err.message : String(err ?? "")
  const match = /^([a-z-]+): /.exec(message)
  return match?.[1] ?? null
}

/** The message without the code prefix, ready to show. */
export function soundErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err ?? "")
  return message.replace(/^[a-z-]+: /, "")
}
