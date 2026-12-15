import type { ImageDownloadProgress, ImageJobEvent, ImageModelSpec, ImageModelState, ImageRecord } from '@shared/image-gen'
import type { ModelFilePaths } from './engine'

/** Where the model declarations come from: the built-in catalog plus the user's own. */
export interface ModelCatalogPort {
  list(): Promise<ImageModelSpec[]>
  get(id: string): Promise<ImageModelSpec | undefined>
}

/** Where the weights live: what is installed, how to get it, how to remove it. */
export interface ModelStorePort {
  state(model: ImageModelSpec): Promise<{ state: Exclude<ImageModelState, 'downloading'>; receivedBytes: number }>
  /** Absolute paths of every file; rejects with `model-not-installed` when something is missing. */
  paths(model: ImageModelSpec): Promise<ModelFilePaths>
  /** Resumable. Rejects with `cancelled` when the signal aborts (the partial stays for next time). */
  download(model: ImageModelSpec, onProgress: (receivedBytes: number) => void, signal: AbortSignal): Promise<void>
  remove(model: ImageModelSpec): Promise<void>
}

/** The pictures the engine has made. */
export interface ImageLibraryPort {
  add(record: ImageRecord, png: Uint8Array): Promise<void>
  list(): Promise<ImageRecord[]>
  get(id: string): Promise<ImageRecord | undefined>
  read(id: string): Promise<Uint8Array>
  update(id: string, patch: Partial<Pick<ImageRecord, 'favorite'>>): Promise<ImageRecord | undefined>
  remove(id: string): Promise<void>
}

/** Where the engine announces what happens: the IPC layer implements it; tests collect it. */
export interface ImageEventsPort {
  job(event: ImageJobEvent): void
  download(progress: ImageDownloadProgress): void
}
