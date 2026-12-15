import { app, BrowserWindow, ipcMain } from 'electron'
import os from 'node:os'
import path from 'node:path'
import type { GenerateRequest, ImageDownloadProgress, ImageJobEvent, ImportRequest, ImprovePromptRequest, UpscaleRequest } from '@shared/image-gen'
import { createImageEngine, type ImageEngine } from './compose'
import { createAiPromptWriter } from './adapters/ai/ai-prompt-writer'
import { ImageEngineError } from './domain/errors'

/**
 * IPC of the image engine. Channel contract (the renderer screen consumes it):
 *
 *   invoke "image:models"           -> { models: ImageModelInfo[]; problems: string[] }
 *   invoke "image:download"         { modelId }                 -> { started: boolean }
 *   invoke "image:download-cancel"  { modelId }                 -> void
 *   invoke "image:remove-model"     { modelId }                 -> void
 *   invoke "image:generate"         GenerateRequest             -> { jobId }  (`edit` set = edit a picture)
 *   invoke "image:improve-prompt"   ImprovePromptRequest        -> ImprovePromptResult
 *   invoke "image:import"           ImportRequest               -> ImageRecord
 *   invoke "image:upscale"          UpscaleRequest              -> { jobId }
 *   invoke "image:cancel"           { jobId }                   -> boolean
 *   invoke "image:history"          -> ImageRecord[]
 *   invoke "image:read"             { id }                      -> Uint8Array (PNG)
 *   invoke "image:favorite"         { id, favorite }            -> ImageRecord | undefined
 *   invoke "image:delete"           { id }                      -> void
 *   invoke "image:reveal-custom"    -> string (path of custom-models.json; the app opens it)
 *   event  "image:download-progress" -> ImageDownloadProgress
 *   event  "image:job"               -> ImageJobEvent
 *
 * Errors cross the bridge as `Error("<code>: <message>")` so the renderer can read the code.
 */

let engine: ImageEngine | null = null

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}

function getEngine(): ImageEngine {
  if (engine) return engine
  engine = createImageEngine({
    dataDir: path.join(app.getPath('userData'), 'image-gen'),
    events: {
      job: (event: ImageJobEvent) => broadcast('image:job', event),
      download: (progress: ImageDownloadProgress) => {
        broadcast('image:download-progress', progress)
        // A finished download may be the first generator: the chat tools exist only when there is one.
        if (progress.done) void refreshInstalledGenerators()
      },
    },
    totalMemGb: () => os.totalmem() / 1024 ** 3,
    binaries: {
      envDir: process.env.ORBIT_SD_BIN_DIR,
      // Packaged: Resources/image-engine. Dev: the folder `npm run sdcpp:build` fills.
      resourcesPath: app.isPackaged ? process.resourcesPath : undefined,
      appPath: app.isPackaged ? undefined : app.getAppPath(),
      platform: process.platform,
      arch: process.arch,
    },
  })
  return engine
}

/** Wraps a handler so an engine error reaches the renderer with its code in the message. */
function handle<A extends unknown[], R>(channel: string, run: (...args: A) => Promise<R> | R): void {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return await run(...(args as A))
    } catch (err) {
      if (err instanceof ImageEngineError) throw new Error(`${err.code}: ${err.message}`)
      throw err
    }
  })
}

export function registerImageIpc(): void {
  const service = () => getEngine().service
  void refreshInstalledGenerators()

  handle('image:models', async () => {
    const { service: s, catalog } = getEngine()
    return { models: await s.models(), problems: await catalog.problems() }
  })
  handle('image:download', (payload: { modelId: string }) => service().startDownload(payload.modelId))
  handle('image:download-cancel', (payload: { modelId: string }) => service().cancelDownload(payload.modelId))
  handle('image:remove-model', async (payload: { modelId: string }) => {
    await service().removeModel(payload.modelId)
    await refreshInstalledGenerators()
  })
  handle('image:generate', (request: GenerateRequest) => service().generate(request))
  handle('image:import', (request: ImportRequest) => service().importImage(request))
  handle('image:improve-prompt', async (request: ImprovePromptRequest) =>
    service().improvePrompt(request, await createAiPromptWriter(request.writer)),
  )
  handle('image:upscale', (request: UpscaleRequest) => service().upscale(request))
  handle('image:cancel', (payload: { jobId: string }) => service().cancel(payload.jobId))
  handle('image:history', () => service().history())
  handle('image:read', (payload: { id: string }) => service().image(payload.id))
  handle('image:favorite', (payload: { id: string; favorite: boolean }) => service().setFavorite(payload.id, payload.favorite))
  handle('image:delete', (payload: { id: string }) => service().deleteImage(payload.id))
  handle('image:reveal-custom', () => {
    const { catalog, customModelsFile } = getEngine()
    catalog.refresh()
    return customModelsFile
  })
}

/** The engine, for the chat tools (they run in the main process, beside the IPC handlers). */
export function getImageEngine(): ImageEngine {
  return getEngine()
}

let installedGenerators: boolean | null = null

/** Looks at the disk again: is there at least one generator ready to use? */
export async function refreshInstalledGenerators(): Promise<boolean> {
  try {
    const models = await getEngine().service.models()
    installedGenerators = models.some((m) => m.spec.kind === 'generator' && m.state === 'installed')
  } catch {
    installedGenerators = false
  }
  return installedGenerators
}

/**
 * Is a generator installed? Synchronous on purpose (the chat assembles its tools without
 * waiting): it answers from the last look at the disk, which the downloads and removals
 * refresh. The very first call starts that look and answers "no".
 */
export function hasInstalledImageGenerator(): boolean {
  if (installedGenerators === null) void refreshInstalledGenerators()
  return installedGenerators === true
}

/** The app is quitting: stops the engine process (it holds GBs of weights). */
export function shutdownImageEngine(): Promise<void> {
  return engine ? engine.service.releaseAll() : Promise.resolve()
}
