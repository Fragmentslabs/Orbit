import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { isSafeImageUrl } from '../image-search/download'
import { USER_AGENT } from '../image-search/search'
import { chooseArchiveFile } from './providers'
import { MAX_VIDEO_BYTES } from './search'
import type { Fetcher, VideoResult } from './types'

/**
 * Downloading the chosen clip. The address came from an API response, so it is not trusted: https
 * only, never to the local network, written to disk as it arrives (a clip is not held in memory),
 * with a size ceiling, and only if the server says it is a video.
 */

const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000
const METADATA_TIMEOUT_MS = 25_000
/** Commons answers 429 when files are asked for in a burst: one retry after a pause. */
const RETRY_DELAY_MS = 4_000

const VIDEO_TYPES = /^(video\/|application\/ogg|application\/octet-stream)/i
const SAFE_EXT = new Set(['mp4', 'm4v', 'webm', 'ogv'])

export interface ResolvedFile {
  url: string
  ext: string
  sizeBytes?: number
}

/** The address and extension to download for a result (the Archive lists its files per item). */
export async function resolveFile(result: VideoResult, fetcher: Fetcher = fetch, maxBytes = MAX_VIDEO_BYTES): Promise<ResolvedFile> {
  if (result.downloadUrl) {
    const ext = (/\.([a-z0-9]{2,4})$/i.exec(result.downloadUrl)?.[1] ?? 'webm').toLowerCase()
    return { url: result.downloadUrl, ext: ext === 'ogg' ? 'ogv' : ext, sizeBytes: result.sizeBytes }
  }
  const identifier = result.id.replace(/^ia:/, '')
  const res = await fetcher(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`the Internet Archive answered ${res.status} for this item`)
  const choice = chooseArchiveFile(identifier, await res.json(), maxBytes)
  if (!choice) throw new Error('this item has no video file to download')
  return { url: choice.url, ext: choice.ext, sizeBytes: choice.sizeBytes }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Downloads `file.url` into `dest`; returns the bytes written. Removes the partial file on failure. */
export async function downloadVideoFile(file: ResolvedFile, dest: string, fetcher: Fetcher = fetch, maxBytes = MAX_VIDEO_BYTES): Promise<number> {
  if (!SAFE_EXT.has(file.ext)) throw new Error(`unsupported video type (.${file.ext})`)
  if (!isSafeImageUrl(file.url)) throw new Error('unsafe or non-https video address')
  if (file.sizeBytes !== undefined && file.sizeBytes > maxBytes) {
    throw new Error(`the file is ${(file.sizeBytes / 1e6).toFixed(0)} MB, above the ${(maxBytes / 1e6).toFixed(0)} MB limit`)
  }
  const request = () =>
    fetcher(file.url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'video/*,*/*;q=0.5' },
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      redirect: 'follow',
    })
  let res = await request()
  if (res.status === 429 || res.status === 503) {
    await wait(RETRY_DELAY_MS)
    res = await request()
  }
  if (!res.ok || !res.body) throw new Error(`the server answered ${res.status}`)
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim()
  if (!VIDEO_TYPES.test(type)) throw new Error(`not a video (${type || 'unknown type'})`)
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (declared > maxBytes) throw new Error(`the file is ${(declared / 1e6).toFixed(0)} MB, above the ${(maxBytes / 1e6).toFixed(0)} MB limit`)

  await fsp.mkdir(path.dirname(dest), { recursive: true })
  let written = 0
  const limit = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      written += chunk.length
      if (written > maxBytes) throw new Error(`the file is above the ${(maxBytes / 1e6).toFixed(0)} MB limit`)
      controller.enqueue(chunk)
    },
  })
  try {
    await pipeline(Readable.fromWeb(res.body.pipeThrough(limit) as never), fs.createWriteStream(dest))
  } catch (err) {
    await fsp.rm(dest, { force: true })
    throw err
  }
  if (written === 0) {
    await fsp.rm(dest, { force: true })
    throw new Error('empty response')
  }
  return written
}
