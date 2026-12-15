import fsp from 'node:fs/promises'
import path from 'node:path'
import { PinnedFileStore, type PinnedModel } from '../../../lab/model-store'
import { ImageEngineError } from '../../domain/errors'
import type { EngineInstallerPort } from '../../ports/engine-installer'
import { manifestFiles, type EngineManifest } from './engine-manifest'

export interface SdEngineInstallerOptions {
  manifest: EngineManifest
  /** `<userData>/image-gen`: the files land in `<dataDir>/bin/`, which the binary lookup already reads. */
  dataDir: string
  platform: NodeJS.Platform
  arch: string
  /** True when the binaries are already usable from somewhere (bundled, dev build, env folder). */
  isAvailable: () => boolean
  fetchImpl?: typeof fetch
}

export class SdEngineInstaller implements EngineInstallerPort {
  private readonly store: PinnedFileStore
  private readonly model: PinnedModel

  constructor(private readonly options: SdEngineInstallerOptions) {
    this.store = new PinnedFileStore({
      root: options.dataDir,
      fetchImpl: options.fetchImpl,
      errors: {
        notInstalled: (message) => new ImageEngineError('engine-unavailable', message),
        downloadFailed: (message) => new ImageEngineError('download-failed', message),
        cancelled: () => new ImageEngineError('cancelled', 'cancelled'),
      },
    })
    // id `bin` makes the store write `<dataDir>/bin/<name>`.
    this.model = { id: 'bin', files: manifestFiles(options.manifest, options.platform, options.arch) }
  }

  get totalBytes(): number {
    return this.options.isAvailable() ? 0 : this.model.files.reduce((sum, file) => sum + file.bytes, 0)
  }

  async state(): Promise<{ installed: boolean; receivedBytes: number }> {
    if (this.options.isAvailable()) return { installed: true, receivedBytes: 0 }
    if (this.model.files.length === 0) return { installed: false, receivedBytes: 0 }
    const stored = await this.store.state(this.model)
    return { installed: stored.state === 'installed', receivedBytes: stored.receivedBytes }
  }

  async install(onProgress: (receivedBytes: number) => void, signal: AbortSignal): Promise<void> {
    if (this.options.isAvailable()) return
    if (this.model.files.length === 0) {
      throw new ImageEngineError(
        'engine-unavailable',
        `no image engine is published for ${this.options.platform}-${this.options.arch}`,
      )
    }
    await this.store.download(this.model, onProgress, signal)
    if (this.options.platform !== 'win32') {
      for (const file of this.model.files) await fsp.chmod(path.join(this.options.dataDir, 'bin', file.name), 0o755)
    }
  }
}
