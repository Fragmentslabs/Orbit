/**
 * Files served to the mobile app over HTTP.
 *
 * The phone has no Electron protocols, so everything it needs
 * to see (image, audio, video, artifact, document, motion/design/slides piece
 * and the font from the library) comes out through a single route:
 *
 *     /api/file/<scope>/<id>/<token>/<relative-path>
 *
 * The token goes in a SEGMENT of the path, and not in the query, because a piece
 * references its dependencies by relative path (`base.css`, `clip.mp4`,
 * `Pricing.html`). Resolved against the document, the relative one inherits the
 * token's directory — that is what makes `/api/file/design/dsg_x/<token>/base.css` work
 * without rewriting anything inside the piece.
 *
 * The `/api/media/<id>?t=` alias still holds for images: it is already
 * delivered and working on the phone, and there is no reason to touch what has not broken.
 */

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { readArtifactAsset, readMedia } from './media'
import { resolveAudioFile } from './audio-store'
import { videoFilePath } from './video/store'
import { VIDEO_STATE_FILE, phoneVideo, phoneVideoFile } from './video/phone-video'
import { MOTION_THREE_PREFIX, findThreeRoot, resolveThreeFile } from './video/motion-three'
import { MOTION_THREE_HELPER, MOTION_THREE_HELPER_PATH } from './video/motion-three-helper'
import { app } from 'electron'
import { getMotion, resolveMotionFile } from './video/motion-store'
import { motionAudioTracks } from './video/motion-audio'
import { MOTION_RUNTIME, MOTION_RUNTIME_PATH, injectMotionRuntime } from './video/motion-runtime'
import { MOTION_SCHEME } from '@shared/media'
import { getDesign, resolveDesignFile } from './design/design-store'
import { getSlides, resolveSlidesFile } from './slides/slides-store'
import { readWebImage } from './web-images/store'
import { resolveFontFile } from './fonts/store'
import { resolveWorkspaceFile } from './companion-files'
import { SERVED_TYPES, isFragmentId, readFragmentAsset } from './fragments/fragment-store'
import { FRAGMENT_CSP, phoneFragmentHtml } from './fragments/fragment-protocol'
import { FRAGMENT_HOST_CSP, FRAGMENT_HOST_FILE, fragmentHostHtml } from './fragments/fragment-phone'
import { COVER_FILE_RE, ensureFragmentCover } from './fragments/fragment-cover'
import { handleFragmentCall } from './fragments/fragment-bridge'
import { transferFile } from './peers/transfers'
import { isAssetScope, createAssetToken, validateAssetToken, type AssetScope } from './companion-token'
import { FONT_SCHEME } from '@shared/media'

/**
 * Types by extension for the files that pass through here. It covers what shows up
 * inside a piece (html/css/js/fonts/media) and what the players ask for.
 */
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.webm': 'video/webm',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.pdf': 'application/pdf',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
}

function contentTypeOf(file: string): string {
  return CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
}

/**
 * No cache by default. Every file here can be REWRITTEN in place keeping
 * the same id — `update_artifact` rewrites the page, `motion_edit` rewrites the
 * composition, `image_edit` may overwrite the image. Caching would serve the
 * old revision, and the symptom would be "I edited it and it did not change on the phone".
 */
const CACHE_REWRITABLE = 'no-store'

/** The requested file, already resolved to a buffer (small ones) or a path. */
interface ResolvedAsset {
  /** Answer 302 to this path (relative to the request's own) instead of serving a body. */
  redirect?: string
  buffer?: Buffer
  file?: string
  contentType: string
  cache: string
  /** Extra response headers (the fragment's closed content security policy). */
  headers?: Record<string, string>
}

/**
 * Reserved name under a motion piece: the audio the phone has to play, resolved by the
 * same module the desktop tab and the render use (motion-audio) — manifest, loose file or
 * nothing. The phone has no way to read `audio.json` itself: the loose-file door has no
 * manifest, and the numbers (gain, fades, offset) are already normalized here.
 */
export const MOTION_AUDIO_PLAN = '__orbit-audio.json'

async function motionAudioPlanAsset(folder: string): Promise<ResolvedAsset> {
  const tracks = await motionAudioTracks(folder).catch(() => [])
  const body = {
    tracks: tracks
      // A track outside the folder is muxed by the render but not served: nothing to play.
      .filter((track) => track.path)
      .map((track) => ({
        name: track.name,
        path: track.path,
        start: track.start,
        end: track.end ?? null,
        offset: track.offset ?? 0,
        gainDb: track.gainDb,
        fadeIn: track.fadeIn,
        fadeOut: track.fadeOut,
        loop: track.loop === true,
        // What the phone can express with a volume envelope: the bed that ducks under the front tracks
        // and the author's volume curve. EQ/compressor/filters/master only exist in the render.
        duck: track.duck === true,
        ...(track.duck && track.duckSettings ? { duckSettings: track.duckSettings } : {}),
        automation: track.fx?.automation ?? [],
      })),
  }
  return {
    buffer: Buffer.from(JSON.stringify(body), 'utf8'),
    contentType: CONTENT_TYPES['.json'],
    cache: CACHE_REWRITABLE,
  }
}

/** `/__orbit-three/…`: the helper module or a file of the `three` package the app ships. */
async function motionThreeAsset(pathname: string): Promise<ResolvedAsset | null> {
  const js = CONTENT_TYPES['.js']
  if (pathname === MOTION_THREE_PREFIX + MOTION_THREE_HELPER_PATH) {
    return { buffer: Buffer.from(MOTION_THREE_HELPER, 'utf8'), contentType: js, cache: CACHE_REWRITABLE }
  }
  const root = findThreeRoot(typeof app?.getAppPath === 'function' ? app.getAppPath() : process.cwd())
  const file = root ? resolveThreeFile(root, pathname.split('?')[0]) : null
  if (!file) return null
  const raw = await fsp.readFile(file).catch(() => null)
  // The package never changes under a running app: the phone may keep it.
  return raw ? { buffer: raw, contentType: js, cache: 'private, max-age=3600' } : null
}

/** Relative path of a piece's entry (motion/slides), with `/`. */
function entryRelative(folder: string, entry: string): string {
  return path.relative(folder, entry).split(path.sep).join('/')
}

/** `text/html` and `text/css` — the two types that can cite a font. */
function isTextualAsset(contentType: string): boolean {
  return /^text\/(?:html|css)/.test(contentType)
}

/**
 * The font URLs that the `<style>` of `font_use` (and design's `fontFacesForFamily`)
 * write into the document: `orbit-font://f/<file>`.
 *
 * `FONT_SCHEME` has no metacharacter, so it needs no escape in the regex.
 */
const FONT_URL_RE = new RegExp(`${FONT_SCHEME}://f/([A-Za-z0-9._-]+)`, 'g')

/**
 * Swaps `orbit-font://f/<file>` for the signed HTTP URL.
 *
 * The font scheme only exists INSIDE Electron: in an artifact loaded by the
 * phone's WebView it does not resolve and the font falls back to the system one, in
 * silence — the symptom is "on the phone the layout uses another font". Since the font
 * file has a validated name (`<hash>.<ext>`, the same as the store's), the token comes out
 * per file and in the `font` scope.
 *
 * This counts ONLY in the companion's HTTP path: the protocol's handler
 * (handleFontRequest, and the HTML the desktop loads) keeps seeing the original
 * URL — the `orbit-font://` has to keep working in the window.
 */
function rewriteFontUrls(text: string, base: string): string {
  if (!text.includes(`${FONT_SCHEME}://f/`)) return text
  return text.replace(FONT_URL_RE, (whole, file: string) => {
    if (!resolveFontFile(file)) return whole
    return `${base}/api/file/font/${file}/${createAssetToken('font', file)}`
  })
}

/** Response from a buffer, rewriting the fonts when it is textual. */
function bufferAsset(
  buffer: Buffer,
  contentType: string,
  base: string | null,
  cache: string = CACHE_REWRITABLE,
): ResolvedAsset {
  return {
    buffer: base && isTextualAsset(contentType)
      ? Buffer.from(rewriteFontUrls(buffer.toString('utf8'), base), 'utf8')
      : buffer,
    contentType,
    cache,
  }
}

/**
 * A file from disk, with the same font rewriting when it is HTML/CSS.
 *
 * Text comes out of the BUFFER (it is small and Range is useless on it); the rest
 * keeps coming out through the path and is streamed with Range by serveAsset.
 */
async function fileAsset(file: string, base: string | null): Promise<ResolvedAsset | null> {
  const contentType = contentTypeOf(file)
  if (!base || !isTextualAsset(contentType)) {
    return { file, contentType, cache: CACHE_REWRITABLE }
  }
  const raw = await fsp.readFile(file).catch(() => null)
  if (!raw) return null
  return bufferAsset(raw, contentType, base)
}

/**
 * Translates (scope, id, relative) into the file that exists on disk. `null` = it does not
 * exist, invalid id or a path that escapes the piece's root — whoever calls
 * answers 404 without distinguishing the cases, so as not to become a disk probe.
 *
 * The `relative` arrives PERCENT-ENCODED and what decodes it is each store's
 * `resolve*File` (the same contract as the scheme handlers). Decoding here
 * would decode twice.
 */
async function resolveAsset(
  scope: AssetScope,
  id: string,
  relative: string,
  /** `http://host:port` as the phone sees the desktop — the base of the font URLs
   *  rewritten inside the HTML/CSS. `null` keeps `orbit-font://` (a desktop peer,
   *  whose own main serves it). */
  base: string | null,
  /** The token of the request: a motion page's runtime and assets must be reachable under it. */
  token = '',
): Promise<ResolvedAsset | null> {
  switch (scope) {
    case 'media': {
      const media = await readMedia(id)
      if (!media) return null
      return {
        buffer: media.buffer,
        contentType: media.contentType,
        cache: 'private, max-age=86400',
      }
    }

    case 'web': {
      const image = await readWebImage(`orbit-web://${id}`)
      if (!image) return null
      return { buffer: image.buffer, contentType: image.contentType, cache: 'private, max-age=86400' }
    }

    case 'artifact': {
      const asset = await readArtifactAsset(id)
      if (!asset) return null
      return bufferAsset(asset.buffer, asset.contentType, base)
    }

    case 'audio': {
      const file = resolveAudioFile(id)
      if (!file) return null
      return { file, contentType: contentTypeOf(file), cache: CACHE_REWRITABLE }
    }

    case 'video': {
      const source = await videoFilePath(id)
      if (!source) return null
      // The phone asks the state first (it starts the H.264 copy when the source is AV1/VP9 …).
      if (relative === VIDEO_STATE_FILE) {
        const { state } = await phoneVideo(source).catch((error: unknown) => ({
          state: { state: 'failed', message: error instanceof Error ? error.message : String(error) } as const,
        }))
        return { buffer: Buffer.from(JSON.stringify(state), 'utf8'), contentType: CONTENT_TYPES['.json'], cache: CACHE_REWRITABLE }
      }
      const file = await phoneVideoFile(source)
      if (!file) return null
      return { file, contentType: contentTypeOf(file), cache: CACHE_REWRITABLE }
    }

    case 'motion': {
      const entry = await getMotion(id)
      if (!entry) return null
      if (relative === MOTION_AUDIO_PLAN) return motionAudioPlanAsset(entry.folder)
      // The bare address is the one the phone stores, but a page opened there would resolve its
      // relative files (`gsap.js`, `fonts/…`) above the token and lose it: it goes to the entry.
      if (!relative) return { redirect: entryRelative(entry.folder, entry.entry), contentType: '', cache: CACHE_REWRITABLE }
      // The runtime the desktop injects into every composition (clock, `seek`, frame capture): the
      // phone's player drives the piece through it, so older pieces that never carried their own
      // are seekable too.
      if (`/${relative}` === MOTION_RUNTIME_PATH) {
        return { buffer: Buffer.from(MOTION_RUNTIME, 'utf8'), contentType: CONTENT_TYPES['.js'], cache: CACHE_REWRITABLE }
      }
      // three.js and the `orbit-three` helper the import map points at: the same files the desktop's
      // scheme handler serves. Without them every `import 'three'` of a piece is a 404 here.
      if (`/${relative}`.startsWith(MOTION_THREE_PREFIX)) return motionThreeAsset(`/${relative}`)
      const file = resolveMotionFile(entry.folder, relative || entryRelative(entry.folder, entry.entry))
      if (!file) return null
      if (base && token && /\.html?$/i.test(file)) {
        const html = await fsp.readFile(file, 'utf8').catch(() => null)
        if (html === null) return null
        // The page asks for the runtime in the desktop's scheme, which the phone cannot open: the
        // same address, under the signed HTTP path.
        const root = `${base}/api/file/motion/${encodeURIComponent(id)}/${token}/`
        const page = injectMotionRuntime(html, MOTION_SCHEME, id).split(`${MOTION_SCHEME}://${id}/`).join(root)
        return bufferAsset(Buffer.from(page, 'utf8'), contentTypeOf(file), base)
      }
      return fileAsset(file, base)
    }

    case 'design': {
      const entry = await getDesign(id)
      if (!entry) return null
      const file = resolveDesignFile(entry.folder, relative || 'canvas.json')
      if (!file) return null
      return fileAsset(file, base)
    }

    case 'slides': {
      const entry = await getSlides(id)
      if (!entry) return null
      if (!relative) return { redirect: entryRelative(entry.folder, entry.entry), contentType: '', cache: CACHE_REWRITABLE }
      const file = resolveSlidesFile(entry.folder, relative || entryRelative(entry.folder, entry.entry))
      if (!file) return null
      return fileAsset(file, base)
    }

    case 'workspace': {
      const file = await resolveWorkspaceFile(id)
      if (!file) return null
      return { file, contentType: contentTypeOf(file), cache: CACHE_REWRITABLE }
    }

    case 'transfer': {
      // A video or a project zip made for a paired desktop: the id is a token this machine issued, and
      // the file is whatever it was registered with — never a path the request names.
      const file = transferFile(id)
      return file ? { file, contentType: contentTypeOf(file), cache: 'no-store' } : null
    }

    case 'fragment': {
      if (!isFragmentId(id)) return null
      // The bare address and the host page: the iframe that holds the fragment (see fragment-phone.ts).
      if (!relative) return { redirect: FRAGMENT_HOST_FILE, contentType: '', cache: CACHE_REWRITABLE }
      if (relative === FRAGMENT_HOST_FILE) {
        return {
          buffer: Buffer.from(fragmentHostHtml(), 'utf8'),
          contentType: CONTENT_TYPES['.html'],
          cache: CACHE_REWRITABLE,
          headers: { 'Content-Security-Policy': FRAGMENT_HOST_CSP },
        }
      }
      // The picture of the page for the phone's list (taken once per revision and theme, served as an image).
      const cover = COVER_FILE_RE.exec(relative)
      if (cover) {
        const port = base ? new URL(base).port : ''
        if (!port) return null
        const theme = cover[1] === 'dark' ? 'dark' : 'light'
        const url = `http://127.0.0.1:${port}/api/file/fragment/${encodeURIComponent(id)}/${token}/${FRAGMENT_HOST_FILE}`
        const file = await ensureFragmentCover(id, theme, url)
        return file ? { file, contentType: 'image/png', cache: 'private, max-age=3600' } : null
      }
      let rel: string
      try {
        rel = decodeURIComponent(relative)
      } catch {
        return null
      }
      const asset = await readFragmentAsset(id, rel)
      if (!asset) return null
      const contentType = SERVED_TYPES[asset.ext] ?? 'application/octet-stream'
      // The same closed policy as the desktop's scheme: no network, no CDN. The only way out is `window.orbit`.
      const headers = { 'Content-Security-Policy': FRAGMENT_CSP, 'X-Content-Type-Options': 'nosniff' }
      const body = asset.ext === 'html' ? Buffer.from(phoneFragmentHtml(asset.data.toString('utf8')), 'utf8') : asset.data
      return { ...bufferAsset(body, contentType, base), headers }
    }

    case 'font': {
      const file = resolveFontFile(id)
      if (!file) return null
      // The name is the hash of the content: the same byte is never rewritten under another
      // name, so here the immutable cache is safe (unlike the rest).
      return {
        file,
        contentType: contentTypeOf(file),
        cache: 'public, max-age=31536000, immutable',
      }
    }
  }
}

/** The host page's read endpoint while a cover is being taken, and the only methods it answers. */
const FRAGMENT_CALL_FILE = '__orbit-call'
const FRAGMENT_COVER_READS: ReadonlySet<string> = new Set(['store.get', 'store.keys'])

/** The `Range` as `<video>`/`<audio>` ask for it: start and end in bytes. */
function parseRange(header: string | undefined, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '')
  if (!match) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2] || 0))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  return { start, end }
}

/**
 * Serves a desktop file to the phone.
 *
 * Range is mandatory here: without it the video does not play and the audio does not seek
 * position — the players ask for the size and request chunks, and the WebView's `<video>`
 * does too. The header decides, and the answer is 206 when it comes.
 */
export async function serveAsset(
  req: IncomingMessage,
  res: ServerResponse,
  scope: string,
  id: string,
  token: string,
  relative: string,
  options: { rewriteFonts?: boolean } = {},
): Promise<void> {
  const headers = (extra: Record<string, string>) => ({
    'Access-Control-Allow-Origin': '*',
    'Accept-Ranges': 'bytes',
    ...extra,
  })

  if (!isAssetScope(scope) || !validateAssetToken(scope, id, token)) {
    res.writeHead(401, headers({ 'Content-Type': 'application/json' }))
    res.end(JSON.stringify({ error: 'Invalid or expired token' }))
    return
  }

  // A read the host page makes while the desktop takes the picture of a fragment (see fragment-cover.ts): only
  // what a preview may do, answered through the same broker, authorized by the signed folder.
  if (scope === 'fragment' && relative === FRAGMENT_CALL_FILE) {
    const query = new URL(req.url ?? '', 'http://x').searchParams
    const method = query.get('m') ?? ''
    let params: unknown = {}
    try {
      params = JSON.parse(query.get('p') ?? '{}')
    } catch {
      /* an unreadable params object is an empty one */
    }
    const result = FRAGMENT_COVER_READS.has(method)
      ? await handleFragmentCall({ fragmentId: id, method, params })
      : { ok: false, error: { code: 'preview', message: 'This is a read-only preview.' } }
    res.writeHead(200, headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }))
    res.end(JSON.stringify(result))
    return
  }

  const base = options.rewriteFonts === false ? null : `http://${req.headers.host ?? 'localhost'}`
  const asset = await resolveAsset(scope, id, relative, base, token)
  if (!asset) {
    res.writeHead(404, headers({ 'Content-Type': 'text/plain; charset=utf-8' }))
    res.end('not found')
    return
  }

  const head = req.method === 'HEAD'

  if (asset.redirect !== undefined) {
    const here = (req.url ?? '').split('?')[0].replace(/\/+$/, '')
    const target = asset.redirect.split('/').map(encodeURIComponent).join('/')
    res.writeHead(302, headers({ Location: `${here}/${target}`, 'Cache-Control': 'no-store' }))
    res.end()
    return
  }

  if (asset.buffer) {
    res.writeHead(200, headers({
      'Content-Type': asset.contentType,
      'Content-Length': String(asset.buffer.length),
      'Cache-Control': asset.cache,
      ...(asset.headers ?? {}),
    }))
    res.end(head ? undefined : asset.buffer)
    return
  }

  const file = asset.file as string
  let size: number
  try {
    const stat = await fsp.stat(file)
    if (!stat.isFile()) throw new Error('not a file')
    size = stat.size
  } catch {
    res.writeHead(404, headers({ 'Content-Type': 'text/plain; charset=utf-8' }))
    res.end('not found')
    return
  }

  const range = parseRange(req.headers.range, size)
  if (range && (range.start >= size || range.start > range.end)) {
    res.writeHead(416, headers({ 'Content-Range': `bytes */${size}` }))
    res.end()
    return
  }

  const start = range?.start ?? 0
  const end = range?.end ?? Math.max(0, size - 1)
  const length = size === 0 ? 0 : end - start + 1

  res.writeHead(range ? 206 : 200, headers({
    'Content-Type': asset.contentType,
    'Content-Length': String(length),
    'Cache-Control': asset.cache,
    ...(asset.headers ?? {}),
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
  }))

  if (head || size === 0) {
    res.end()
    return
  }

  const stream = fs.createReadStream(file, { start, end })
  stream.on('error', () => res.destroy())
  stream.pipe(res)
}
