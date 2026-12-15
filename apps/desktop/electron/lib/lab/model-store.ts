import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { sha256OfFile } from '../model-pinning'

/**
 * The model store every Lab section uses: `<root>/<model id>/<file name>` on the local disk.
 *
 * The file in transit is `<name>.part`, kept when the download is cancelled or the network
 * drops; the next attempt continues from the last byte (HTTP Range). A file is promoted to its
 * final name only after its size and sha256 match what the catalog declared, so a name that
 * exists on disk is a name that was verified. Files with a `localPath` are used where they are.
 *
 * It is structural on purpose: a section's model spec only has to carry an `id` and `files`.
 * Errors come from the section (`StoreErrors`), so each section keeps its own error type.
 */

export interface PinnedFile {
  /** What the file is for, in the section's own vocabulary. */
  role: string
  /** Name inside the model folder. */
  name: string
  url?: string
  bytes: number
  sha256?: string
  /** A file the person already has: used where it is, never copied, downloaded or deleted. */
  localPath?: string
}

export interface PinnedModel {
  id: string
  files: PinnedFile[]
}

export interface StoreErrors {
  notInstalled(message: string): Error
  downloadFailed(message: string): Error
  cancelled(): Error
}

export type StoredState = 'installed' | 'not-installed'

function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size
  } catch {
    return 0
  }
}

export interface PinnedFileStoreOptions {
  root: string
  errors: StoreErrors
  fetchImpl?: typeof fetch
}

export class PinnedFileStore {
  private readonly root: string
  private readonly errors: StoreErrors
  private readonly fetchImpl: typeof fetch

  constructor(options: PinnedFileStoreOptions) {
    this.root = options.root
    this.errors = options.errors
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  private dir(model: PinnedModel): string {
    return path.join(this.root, model.id)
  }

  private target(model: PinnedModel, file: PinnedFile): string {
    return file.localPath ?? path.join(this.dir(model), file.name)
  }

  private isComplete(model: PinnedModel, file: PinnedFile): boolean {
    const size = sizeOf(this.target(model, file))
    return file.localPath ? size > 0 : size === file.bytes
  }

  async state(model: PinnedModel): Promise<{ state: StoredState; receivedBytes: number }> {
    let received = 0
    let complete = true
    for (const file of model.files) {
      if (file.localPath) {
        if (!this.isComplete(model, file)) complete = false
        continue
      }
      const target = this.target(model, file)
      if (this.isComplete(model, file)) received += file.bytes
      else {
        complete = false
        received += Math.min(sizeOf(`${target}.part`), file.bytes)
      }
    }
    return { state: complete ? 'installed' : 'not-installed', receivedBytes: received }
  }

  /** Absolute path of every file by role; throws `notInstalled` when something is missing. */
  async pathsByRole(model: PinnedModel): Promise<Record<string, string>> {
    const paths: Record<string, string> = {}
    for (const file of model.files) {
      if (!this.isComplete(model, file)) {
        throw this.errors.notInstalled(`"${file.name}" of ${model.id} is not on disk`)
      }
      paths[file.role] = this.target(model, file)
    }
    return paths
  }

  async download(model: PinnedModel, onProgress: (receivedBytes: number) => void, signal: AbortSignal): Promise<void> {
    const wanted = model.files.filter((file) => !file.localPath)
    let done = 0
    for (const file of wanted) if (this.isComplete(model, file)) done += file.bytes
    onProgress(done)

    for (const file of wanted) {
      if (this.isComplete(model, file)) continue
      const base = done
      await this.fetchFile(model, file, signal, (received) => onProgress(base + received))
      done += file.bytes
      onProgress(done)
    }
  }

  private async fetchFile(
    model: PinnedModel,
    file: PinnedFile,
    signal: AbortSignal,
    onBytes: (received: number) => void,
  ): Promise<void> {
    if (!file.url) throw this.errors.downloadFailed(`"${file.name}" has no url`)
    const dest = this.target(model, file)
    const part = `${dest}.part`
    await fsp.mkdir(path.dirname(dest), { recursive: true })

    let have = sizeOf(part)
    if (have > file.bytes) {
      await fsp.rm(part, { force: true })
      have = 0
    }

    if (have < file.bytes) {
      let response: Response
      try {
        response = await this.fetchImpl(file.url, { headers: have > 0 ? { Range: `bytes=${have}-` } : {}, signal })
      } catch (err) {
        if (signal.aborted) throw this.errors.cancelled()
        throw this.errors.downloadFailed(`could not reach the origin of "${file.name}": ${(err as Error).message}`)
      }
      if (response.status === 416) {
        // The partial is not a prefix of the origin any more: start over.
        await fsp.rm(part, { force: true })
        throw this.errors.downloadFailed(`the partial download of "${file.name}" was refused; try again`)
      }
      if (!response.ok || !response.body) {
        throw this.errors.downloadFailed(`the origin answered ${response.status} for "${file.name}"`)
      }
      // 200 to a Range request = the origin ignored it and sends everything again.
      const resumed = have > 0 && response.status === 206
      if (!resumed) have = 0

      const handle = await fsp.open(part, resumed ? 'a' : 'w')
      let written = have
      try {
        const reader = response.body.getReader()
        for (;;) {
          if (signal.aborted) {
            await reader.cancel().catch(() => undefined)
            throw this.errors.cancelled()
          }
          const { done, value } = await reader.read()
          if (done) break
          await handle.write(value)
          written += value.byteLength
          onBytes(written)
        }
      } catch (err) {
        if (signal.aborted) throw this.errors.cancelled()
        throw this.errors.downloadFailed(`the download of "${file.name}" was interrupted: ${(err as Error).message}`)
      } finally {
        await handle.close()
      }
    }

    const size = sizeOf(part)
    if (size !== file.bytes) {
      throw this.errors.downloadFailed(`incomplete download of "${file.name}" (${size} of ${file.bytes} bytes)`)
    }
    if (file.sha256) {
      const digest = await sha256OfFile(part)
      if (digest !== file.sha256) {
        await fsp.rm(part, { force: true })
        throw this.errors.downloadFailed(`corrupted file "${file.name}" (sha256 mismatch)`)
      }
    }
    await fsp.rename(part, dest)
  }

  async remove(model: PinnedModel): Promise<void> {
    // Only what this store wrote; a `localPath` file belongs to the person.
    await fsp.rm(this.dir(model), { recursive: true, force: true })
  }
}
