import type { SpeechModelSpec, SpeechModelState } from '@shared/voice-gen'
import { PinnedFileStore } from '../../../lab/model-store'
import { VoiceEngineError } from '../../domain/errors'
import type { SpeechModelStorePort } from '../../ports/storage'

/** `SpeechModelStorePort` on the local disk, with the Lab's download, resume and verification rules. */
export class NodeSpeechModelStore implements SpeechModelStorePort {
  private readonly files: PinnedFileStore

  constructor(options: { root: string; fetchImpl?: typeof fetch }) {
    this.files = new PinnedFileStore({
      root: options.root,
      fetchImpl: options.fetchImpl,
      errors: {
        notInstalled: (message) => new VoiceEngineError('model-not-installed', message),
        downloadFailed: (message) => new VoiceEngineError('download-failed', message),
        cancelled: () => new VoiceEngineError('cancelled', 'cancelled'),
      },
    })
  }

  state(model: SpeechModelSpec): Promise<{ state: Exclude<SpeechModelState, 'downloading'>; receivedBytes: number }> {
    return this.files.state(model)
  }

  async paths(model: SpeechModelSpec): Promise<{ model: string }> {
    const paths = await this.files.pathsByRole(model)
    return { model: paths.model }
  }

  download(model: SpeechModelSpec, onProgress: (receivedBytes: number) => void, signal: AbortSignal): Promise<void> {
    return this.files.download(model, onProgress, signal)
  }

  remove(model: SpeechModelSpec): Promise<void> {
    return this.files.remove(model)
  }
}
