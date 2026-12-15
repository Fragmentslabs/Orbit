/**
 * Gets the runtime binaries (sd-server, sd-cli) onto the machine. They are not shipped with the
 * app: whoever never opens the Images tab should not carry them. The service installs them
 * together with the first model, so the person sees one download.
 */
export interface EngineInstallerPort {
  /** Size of what `install` would fetch for this platform; 0 when there is nothing to fetch. */
  readonly totalBytes: number
  /** `installed` is true when the binaries can be found, wherever they come from (bundled, dev build, downloaded). */
  state(): Promise<{ installed: boolean; receivedBytes: number }>
  /** Resumable. Rejects with `cancelled` when the signal aborts, `engine-unavailable` when nothing is published for this platform. */
  install(onProgress: (receivedBytes: number) => void, signal: AbortSignal): Promise<void>
}
