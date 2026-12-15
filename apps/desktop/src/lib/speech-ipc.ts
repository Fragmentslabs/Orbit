import type { LabDownloadProgress } from "@shared/lab"
import type {
  CloneVoiceRequest,
  SpeechJobEvent,
  SpeechModelInfo,
  SpeechRecord,
  SynthesizeRequest,
  VoiceRecord,
} from "@shared/voice-gen"

/**
 * The renderer's bridge to main's voice channels (`speech:*`). Errors from the engine arrive as
 * `Error("<code>: <message>")`; `speechErrorCode` reads the code back.
 */
export const speechApi = {
  models: () => window.ipcRenderer.invoke("speech:models") as Promise<SpeechModelInfo[]>,
  acceptLicense: (modelId: string) => window.ipcRenderer.invoke("speech:accept-license", { modelId }) as Promise<void>,
  download: (modelId: string) => window.ipcRenderer.invoke("speech:download", { modelId }) as Promise<{ started: boolean }>,
  cancelDownload: (modelId: string) => window.ipcRenderer.invoke("speech:download-cancel", { modelId }) as Promise<void>,
  removeModel: (modelId: string) => window.ipcRenderer.invoke("speech:remove-model", { modelId }) as Promise<void>,
  voices: () => window.ipcRenderer.invoke("speech:voices") as Promise<VoiceRecord[]>,
  referenceLimit: () => window.ipcRenderer.invoke("speech:reference-limit") as Promise<number>,
  clone: (request: CloneVoiceRequest) => window.ipcRenderer.invoke("speech:clone", request) as Promise<VoiceRecord>,
  deleteVoice: (name: string) => window.ipcRenderer.invoke("speech:delete-voice", { name }) as Promise<void>,
  synthesize: (request: SynthesizeRequest) => window.ipcRenderer.invoke("speech:synthesize", request) as Promise<{ jobId: string }>,
  cancel: (jobId: string) => window.ipcRenderer.invoke("speech:cancel", { jobId }) as Promise<boolean>,
  history: () => window.ipcRenderer.invoke("speech:history") as Promise<SpeechRecord[]>,
  read: (id: string) => window.ipcRenderer.invoke("speech:read", { id }) as Promise<Uint8Array>,
  favorite: (id: string, favorite: boolean) =>
    window.ipcRenderer.invoke("speech:favorite", { id, favorite }) as Promise<SpeechRecord | undefined>,
  remove: (id: string) => window.ipcRenderer.invoke("speech:delete", { id }) as Promise<void>,
  status: () => window.ipcRenderer.invoke("speech:status") as Promise<{ running: boolean; modelId?: string }>,
  stop: () => window.ipcRenderer.invoke("speech:stop") as Promise<void>,
  onJob: (listener: (event: SpeechJobEvent) => void) => {
    const wrapper = window.ipcRenderer.on("speech:job", (payload) => listener(payload as SpeechJobEvent))
    return () => window.ipcRenderer.off("speech:job", wrapper)
  },
  onDownloadProgress: (listener: (progress: LabDownloadProgress) => void) => {
    const wrapper = window.ipcRenderer.on("speech:download-progress", (payload) => listener(payload as LabDownloadProgress))
    return () => window.ipcRenderer.off("speech:download-progress", wrapper)
  },
}

const CODES = [
  "invalid-request",
  "unknown-model",
  "model-not-installed",
  "engine-unavailable",
  "engine-failed",
  "download-failed",
  "license-not-accepted",
  "consent-required",
  "reference-invalid",
  "not-found",
  "cancelled",
]

/** The engine error code in a rejected invoke ("model-not-installed: ..."), or null. */
export function speechErrorCode(err: unknown): string | null {
  const message = err instanceof Error ? err.message : String(err)
  const match = new RegExp(`(?:^|:\\s)(${CODES.join("|")}):`).exec(message)
  return match ? match[1] : null
}

/** The message without the code prefix and without Electron's "Error invoking remote method". */
export function speechErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, "").replace(/^[a-z-]+:\s/, "")
}
