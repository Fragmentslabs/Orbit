import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import path from 'node:path'
import type { GenerateSoundRequest, SoundJobEvent, SoundVariant } from '@shared/sound-gen'
import { NodeSoundLibrary } from './adapters/node/sound-library'
import { Sa3CppEngine } from './adapters/sa3cpp/sa3cpp'
import { SoundService } from './application/sound-service'
import { SoundEngineError } from './domain/errors'

/**
 * IPC of the Music & SFX section. Channel contract (the renderer screen consumes it):
 *
 *   invoke "sound:setup"           -> SoundSetup
 *   invoke "sound:pick-binary"     -> SoundSetup    (file dialog; unchanged when cancelled)
 *   invoke "sound:pick-models-dir" -> SoundSetup    (folder dialog; unchanged when cancelled)
 *   invoke "sound:set-variant"     { variant }      -> SoundSetup
 *   invoke "sound:generate"        GenerateSoundRequest -> { jobId }
 *   invoke "sound:cancel"          { jobId }        -> boolean
 *   invoke "sound:history"         -> SoundRecord[]
 *   invoke "sound:read"            { id }           -> Uint8Array (WAV)
 *   invoke "sound:favorite"        { id, favorite } -> SoundRecord | undefined
 *   invoke "sound:delete"          { id }           -> void
 *   invoke "sound:status"          -> { running, variant? }
 *   invoke "sound:stop"            -> void          (stops the runtime process)
 *   event  "sound:job"             -> SoundJobEvent
 *
 * Errors cross the bridge as `Error("<code>: <message>")` so the renderer can read the code.
 */

let service: SoundService | null = null

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}

function getService(): SoundService {
  if (service) return service
  const library = new NodeSoundLibrary(path.join(app.getPath('userData'), 'sound-gen'))
  const engine = new Sa3CppEngine(async () => {
    const settings = await library.settings()
    return { binaryPath: settings.binaryPath ?? '', modelsDir: settings.modelsDir ?? '' }
  })
  service = new SoundService({
    engine,
    store: library,
    events: { job: (event: SoundJobEvent) => broadcast('sound:job', event) },
  })
  return service
}

function handle<A extends unknown[], R>(channel: string, run: (...args: A) => Promise<R> | R): void {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return await run(...(args as A))
    } catch (err) {
      if (err instanceof SoundEngineError) throw new Error(`${err.code}: ${err.message}`)
      throw err
    }
  })
}

export function registerSoundIpc(): void {
  const svc = () => getService()

  handle('sound:setup', () => svc().setup())
  handle('sound:pick-binary', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openFile'] })
    if (result.canceled || !result.filePaths[0]) return svc().setup()
    return svc().setBinary(result.filePaths[0])
  })
  handle('sound:pick-models-dir', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'] })
    if (result.canceled || !result.filePaths[0]) return svc().setup()
    return svc().setModelsDir(result.filePaths[0])
  })
  handle('sound:set-variant', (payload: { variant: SoundVariant }) => svc().setVariant(payload.variant))
  handle('sound:generate', (request: GenerateSoundRequest) => svc().generate({ ...request, origin: 'lab' }))
  handle('sound:cancel', (payload: { jobId: string }) => svc().cancel(payload.jobId))
  handle('sound:history', () => svc().history())
  handle('sound:read', (payload: { id: string }) => svc().audio(payload.id))
  handle('sound:favorite', (payload: { id: string; favorite: boolean }) => svc().setFavorite(payload.id, payload.favorite))
  handle('sound:delete', (payload: { id: string }) => svc().deleteRecording(payload.id))
  handle('sound:status', () => svc().status())
  handle('sound:stop', () => svc().releaseAll())
}

/** Stops a generation still running when the app quits. */
export async function shutdownSoundEngine(): Promise<void> {
  await service?.releaseAll()
}
