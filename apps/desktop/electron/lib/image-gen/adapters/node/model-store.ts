import type { ImageModelSpec, ImageModelState } from '@shared/image-gen'
import { PinnedFileStore } from '../../../lab/model-store'
import { ImageEngineError } from '../../domain/errors'
import type { ModelFilePaths } from '../../ports/engine'
import type { ModelStorePort } from '../../ports/storage'

/**
 * `ModelStorePort` on the local disk: `<root>/<model id>/<file name>`. The download, resume and
 * verification rules are the Lab's (`lab/model-store.ts`); this class only gives them the image
 * engine's errors and paths.
 */
export interface NodeModelStoreOptions {
  root: string
  fetchImpl?: typeof fetch
}

export class NodeModelStore implements ModelStorePort {
  private readonly files: PinnedFileStore

  constructor(options: NodeModelStoreOptions) {
    this.files = new PinnedFileStore({
      root: options.root,
      fetchImpl: options.fetchImpl,
      errors: {
        notInstalled: (message) => new ImageEngineError('model-not-installed', message),
        downloadFailed: (message) => new ImageEngineError('download-failed', message),
        cancelled: () => new ImageEngineError('cancelled', 'cancelled'),
      },
    })
  }

  state(model: ImageModelSpec): Promise<{ state: Exclude<ImageModelState, 'downloading'>; receivedBytes: number }> {
    return this.files.state(model)
  }

  async paths(model: ImageModelSpec): Promise<ModelFilePaths> {
    return (await this.files.pathsByRole(model)) as ModelFilePaths
  }

  download(model: ImageModelSpec, onProgress: (receivedBytes: number) => void, signal: AbortSignal): Promise<void> {
    return this.files.download(model, onProgress, signal)
  }

  remove(model: ImageModelSpec): Promise<void> {
    return this.files.remove(model)
  }
}
