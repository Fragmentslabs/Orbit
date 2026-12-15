import path from 'node:path'
import type { ImageModelSpec } from '@shared/image-gen'
import { EngineRegistry } from './application/engine-registry'
import { ImageService } from './application/image-service'
import { BUILTIN_MODELS } from './catalog/builtin-models'
import { LayeredCatalog } from './adapters/node/custom-catalog'
import { nodeCodec } from './adapters/node/codec'
import { NodeImageLibrary } from './adapters/node/library'
import { NodeModelStore } from './adapters/node/model-store'
import { SdCppGenerator } from './adapters/sdcpp/generator'
import { resolveSdBinary, type BinaryLocations } from './adapters/sdcpp/binary'
import { SdEngineInstaller } from './adapters/sdcpp/engine-installer'
import engineManifest from './adapters/sdcpp/engine-manifest.json'
import type { EngineManifest } from './adapters/sdcpp/engine-manifest'
import { SdServerManager } from './adapters/sdcpp/server-manager'
import { SdCppUpscaler } from './adapters/sdcpp/upscaler'
import type { ImageEventsPort } from './ports/storage'

/**
 * The composition root: the one place that knows which concrete adapters exist and wires them
 * to the application service. Electron and IPC stay outside (see `index.ts`), so this is also
 * what the dev script and any future headless use call.
 *
 * To support another runtime: write an adapter for `ImageGeneratorPort` / `ImageUpscalerPort`
 * and register it here under its `engine` id. Models then choose it with `engine: '<id>'`.
 */
export interface ImageEngineOptions {
  /** `<userData>/image-gen`: models, images, `custom-models.json` and `bin/` live under it. */
  dataDir: string
  events: ImageEventsPort
  totalMemGb: () => number
  binaries: Omit<BinaryLocations, 'dataDir'>
  /** Built-in catalog override (tests). */
  builtin?: ImageModelSpec[]
}

export interface ImageEngine {
  service: ImageService
  catalog: LayeredCatalog
  /** Where the person's own model declarations go. */
  customModelsFile: string
}

export function createImageEngine(options: ImageEngineOptions): ImageEngine {
  const where: BinaryLocations = { ...options.binaries, dataDir: options.dataDir }
  const customModelsFile = path.join(options.dataDir, 'custom-models.json')
  const catalog = new LayeredCatalog(options.builtin ?? BUILTIN_MODELS, customModelsFile)

  const servers = new SdServerManager({ resolveBinary: () => resolveSdBinary('sd-server', where) })
  const engines = new EngineRegistry()
    .registerGenerator(new SdCppGenerator({ servers }))
    .registerUpscaler(new SdCppUpscaler({ resolveBinary: () => resolveSdBinary('sd-cli', where) }))

  const installer = new SdEngineInstaller({
    manifest: engineManifest as EngineManifest,
    dataDir: options.dataDir,
    platform: where.platform,
    arch: where.arch,
    isAvailable: () => resolveSdBinary('sd-server', where) !== null && resolveSdBinary('sd-cli', where) !== null,
  })

  const service = new ImageService({
    installer,
    catalog,
    store: new NodeModelStore({ root: path.join(options.dataDir, 'models') }),
    library: new NodeImageLibrary(path.join(options.dataDir, 'images')),
    events: options.events,
    engines,
    codec: nodeCodec,
    totalMemGb: options.totalMemGb,
  })
  return { service, catalog, customModelsFile }
}
