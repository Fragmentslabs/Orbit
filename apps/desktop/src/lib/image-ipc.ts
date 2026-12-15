import type {
  GenerateRequest,
  ImageDownloadProgress,
  ImageJobEvent,
  ImageModelInfo,
  ImageRecord,
  ImportRequest,
  ImprovePromptRequest,
  ImprovePromptResult,
  UpscaleRequest,
} from "@shared/image-gen"

/**
 * The renderer's bridge to main's image channels (`image:*`). Errors from the engine arrive as
 * `Error("<code>: <message>")`; `imageErrorCode` reads the code back.
 */
export const imageApi = {
  models: () =>
    window.ipcRenderer.invoke("image:models") as Promise<{ models: ImageModelInfo[]; problems: string[] }>,
  download: (modelId: string) => window.ipcRenderer.invoke("image:download", { modelId }) as Promise<{ started: boolean }>,
  cancelDownload: (modelId: string) => window.ipcRenderer.invoke("image:download-cancel", { modelId }) as Promise<void>,
  removeModel: (modelId: string) => window.ipcRenderer.invoke("image:remove-model", { modelId }) as Promise<void>,
  generate: (request: GenerateRequest) => window.ipcRenderer.invoke("image:generate", request) as Promise<{ jobId: string }>,
  import: (request: ImportRequest) => window.ipcRenderer.invoke("image:import", request) as Promise<ImageRecord>,
  improvePrompt: (request: ImprovePromptRequest) =>
    window.ipcRenderer.invoke("image:improve-prompt", request) as Promise<ImprovePromptResult>,
  upscale: (request: UpscaleRequest) => window.ipcRenderer.invoke("image:upscale", request) as Promise<{ jobId: string }>,
  cancel: (jobId: string) => window.ipcRenderer.invoke("image:cancel", { jobId }) as Promise<boolean>,
  history: () => window.ipcRenderer.invoke("image:history") as Promise<ImageRecord[]>,
  read: (id: string) => window.ipcRenderer.invoke("image:read", { id }) as Promise<Uint8Array>,
  favorite: (id: string, favorite: boolean) =>
    window.ipcRenderer.invoke("image:favorite", { id, favorite }) as Promise<ImageRecord | undefined>,
  remove: (id: string) => window.ipcRenderer.invoke("image:delete", { id }) as Promise<void>,
  customModelsFile: () => window.ipcRenderer.invoke("image:reveal-custom") as Promise<string>,
  onJob: (listener: (event: ImageJobEvent) => void) => {
    const wrapper = window.ipcRenderer.on("image:job", (payload) => listener(payload as ImageJobEvent))
    return () => window.ipcRenderer.off("image:job", wrapper)
  },
  onDownloadProgress: (listener: (progress: ImageDownloadProgress) => void) => {
    const wrapper = window.ipcRenderer.on("image:download-progress", (payload) =>
      listener(payload as ImageDownloadProgress),
    )
    return () => window.ipcRenderer.off("image:download-progress", wrapper)
  },
}

/** The engine error code in a rejected invoke ("model-not-installed: ..."), or null. */
export function imageErrorCode(err: unknown): string | null {
  const message = err instanceof Error ? err.message : String(err)
  const match = /(?:^|:\s)((?:invalid-request|unknown-model|model-not-installed|engine-unavailable|engine-failed|download-failed|not-found|cancelled)):/.exec(message)
  return match ? match[1] : null
}

/** The message without the code prefix and without Electron's "Error invoking remote method". */
export function imageErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, "").replace(/^[a-z-]+:\s/, "")
}
