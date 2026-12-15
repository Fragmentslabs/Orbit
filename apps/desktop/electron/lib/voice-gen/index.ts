import { app, BrowserWindow, ipcMain } from 'electron'
import os from 'node:os'
import path from 'node:path'
import type { LabDownloadProgress } from '@shared/lab'
import type { CloneVoiceRequest, SpeechJobEvent, SynthesizeRequest } from '@shared/voice-gen'
import { getLabSettingsStore, onLabSettingsChanged } from '../lab'
import { getImageEngine } from '../image-gen'
import { resolveFfmpeg } from '../video/ffmpeg'
import { createVoiceEngine, type VoiceEngine } from './compose'
import { VoiceEngineError } from './domain/errors'
import { setSpeechToolState } from './tool-state'

/**
 * IPC of the voice section. Channel contract (the renderer screen consumes it):
 *
 *   invoke "speech:models"           -> SpeechModelInfo[]
 *   invoke "speech:accept-license"   { modelId }                -> void
 *   invoke "speech:download"         { modelId }                -> { started: boolean }
 *   invoke "speech:download-cancel"  { modelId }                -> void
 *   invoke "speech:remove-model"     { modelId }                -> void
 *   invoke "speech:voices"           -> VoiceRecord[]           (the default voice first)
 *   invoke "speech:reference-limit"  -> number                  (longest reference, seconds)
 *   invoke "speech:clone"            CloneVoiceRequest          -> VoiceRecord
 *   invoke "speech:delete-voice"     { name }                   -> void
 *   invoke "speech:synthesize"       SynthesizeRequest          -> { jobId }
 *   invoke "speech:cancel"           { jobId }                  -> boolean
 *   invoke "speech:history"          -> SpeechRecord[]
 *   invoke "speech:read"             { id }                     -> Uint8Array (WAV)
 *   invoke "speech:favorite"         { id, favorite }           -> SpeechRecord | undefined
 *   invoke "speech:delete"           { id }                     -> void
 *   invoke "speech:status"           -> { running, modelId? }
 *   invoke "speech:stop"             -> void                    (frees the memory now)
 *   event  "speech:download-progress" -> LabDownloadProgress
 *   event  "speech:job"               -> SpeechJobEvent
 *
 * Errors cross the bridge as `Error("<code>: <message>")` so the renderer can read the code.
 */

let engine: VoiceEngine | null = null

/** A machine with this much RAM or less does not keep the image and the voice engines warm together. */
const SMALL_MACHINE_GB = 16

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}

function getEngine(): VoiceEngine {
  if (engine) return engine
  const totalMemGb = () => os.totalmem() / 1024 ** 3
  engine = createVoiceEngine({
    dataDir: path.join(app.getPath('userData'), 'voice-gen'),
    events: {
      job: (event: SpeechJobEvent) => broadcast('speech:job', event),
      download: (progress: LabDownloadProgress) => {
        broadcast('speech:download-progress', progress)
        if (progress.done) void refreshSpeechToolState()
      },
    },
    totalMemGb,
    binaries: {
      envDir: process.env.ORBIT_AUDIO_BIN_DIR,
      // Packaged: Resources/audio-engine. Dev: the folder `npm run audiocpp:build` fills.
      resourcesPath: app.isPackaged ? process.resourcesPath : undefined,
      appPath: app.isPackaged ? undefined : app.getAppPath(),
      platform: process.platform,
      arch: process.arch,
    },
    ffmpeg: () => resolveFfmpeg()?.ffmpeg ?? null,
    // Memory policy (docs/lab-voice.md): on a small machine the image engine, if it is idle, is
    // stopped before the voice model loads. It reloads on its next job. Never the other way round,
    // and never while it is working.
    beforeLoad: async () => {
      if (totalMemGb() <= SMALL_MACHINE_GB) await getImageEngine().service.releaseIfIdle()
    },
  })
  return engine
}

function handle<A extends unknown[], R>(channel: string, run: (...args: A) => Promise<R> | R): void {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return await run(...(args as A))
    } catch (err) {
      if (err instanceof VoiceEngineError) throw new Error(`${err.code}: ${err.message}`)
      throw err
    }
  })
}

export function registerVoiceIpc(): void {
  const service = () => getEngine().service
  void refreshSpeechToolState()
  onLabSettingsChanged(() => void refreshSpeechToolState())

  handle('speech:models', () => service().models())
  handle('speech:accept-license', (payload: { modelId: string }) => service().acceptLicense(payload.modelId))
  handle('speech:download', (payload: { modelId: string }) => service().startDownload(payload.modelId))
  handle('speech:download-cancel', (payload: { modelId: string }) => service().cancelDownload(payload.modelId))
  handle('speech:remove-model', async (payload: { modelId: string }) => {
    await service().removeModel(payload.modelId)
    await refreshSpeechToolState()
  })
  handle('speech:voices', () => service().voices())
  handle('speech:reference-limit', () => service().referenceLimitSeconds())
  handle('speech:clone', async (request: CloneVoiceRequest) => {
    const record = await service().cloneVoice(request)
    await refreshSpeechToolState()
    return record
  })
  handle('speech:delete-voice', async (payload: { name: string }) => {
    await service().deleteVoice(payload.name)
    await refreshSpeechToolState()
  })
  handle('speech:synthesize', (request: SynthesizeRequest) => service().synthesize({ ...request, origin: 'lab' }))
  handle('speech:cancel', (payload: { jobId: string }) => service().cancel(payload.jobId))
  handle('speech:history', () => service().history())
  handle('speech:read', (payload: { id: string }) => service().audio(payload.id))
  handle('speech:favorite', (payload: { id: string; favorite: boolean }) => service().setFavorite(payload.id, payload.favorite))
  handle('speech:delete', (payload: { id: string }) => service().deleteRecording(payload.id))
  handle('speech:status', () => service().status())
  handle('speech:stop', () => service().releaseAll())
}

/** The engine, for the chat tools (they run in the main process, beside the IPC handlers). */
export function getVoiceEngine(): VoiceEngine {
  return getEngine()
}

/** Looks at the disk and the settings again and tells the chat what it can offer. */
export async function refreshSpeechToolState(): Promise<void> {
  try {
    const service = getEngine().service
    const [activated, active, voices] = await Promise.all([
      getLabSettingsStore().isActivated('voice'),
      service.activeModel(),
      service.voices(),
    ])
    setSpeechToolState({
      activated,
      model: active?.spec ?? null,
      voices: voices.filter((v) => v.kind === 'cloned').map((v) => v.name),
    })
  } catch {
    setSpeechToolState({ activated: false, model: null, voices: [] })
  }
}

/** The app is quitting: stops the engine process (it holds GBs of weights). */
export function shutdownVoiceEngine(): Promise<void> {
  return engine ? engine.service.releaseAll() : Promise.resolve()
}
