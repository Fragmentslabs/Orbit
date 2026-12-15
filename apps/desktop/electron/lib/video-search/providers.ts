import type { MediaCredit } from '@shared/media'
import { attributionLine, isPublicDomain, plainText } from '../image-search/providers'
import type { VideoResult } from './types'

/**
 * Translation of the responses of the Internet Archive and Wikimedia Commons into one format.
 * Pure: the real responses are recorded in fixtures.
 */

// ------------------------------------------------------------ Internet Archive

interface ArchiveDoc {
  identifier?: string
  title?: string | string[]
  creator?: string | string[]
  licenseurl?: string
  year?: string | number
  description?: string | string[]
}

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value)

/** `http://creativecommons.org/licenses/by-sa/4.0/` → `CC BY-SA 4.0`; the public-domain URLs → `Public domain`. */
export function archiveLicenseName(url: string | undefined): string {
  if (!url) return ''
  const u = url.toLowerCase()
  if (u.includes('publicdomain/zero') || u.includes('/zero/')) return 'CC0 1.0'
  if (u.includes('publicdomain') || u.includes('/mark/')) return 'Public domain'
  const match = /creativecommons\.org\/licenses\/([a-z-]+)\/(\d+(?:\.\d+)?)/.exec(u)
  return match ? `CC ${match[1].toUpperCase()} ${match[2]}` : ''
}

export function parseArchive(json: unknown): VideoResult[] {
  const docs = (json as { response?: { docs?: ArchiveDoc[] } } | null)?.response?.docs
  if (!Array.isArray(docs)) return []
  const out: VideoResult[] = []
  for (const doc of docs) {
    const identifier = doc.identifier
    // A file with no stated license is not offered: the credit line would have to guess.
    const license = archiveLicenseName(doc.licenseurl)
    if (!identifier || !license) continue
    const title = plainText(first(doc.title)) || identifier
    const creator = plainText(first(doc.creator)) || undefined
    const sourceUrl = `https://archive.org/details/${identifier}`
    const credit: MediaCredit = {
      title,
      creator,
      license,
      licenseUrl: doc.licenseurl,
      sourceUrl,
      provider: 'archive',
      attribution: attributionLine({ title, creator, license, licenseUrl: doc.licenseurl, sourceUrl }),
    }
    out.push({
      id: `ia:${identifier}`,
      provider: 'archive',
      title,
      thumbUrl: `https://archive.org/services/img/${identifier}`,
      year: doc.year !== undefined ? String(doc.year) : undefined,
      description: plainText(first(doc.description)).slice(0, 200) || undefined,
      credit,
    })
  }
  return out
}

interface ArchiveFile {
  name?: string
  format?: string
  size?: string | number
  source?: string
}

/** A file of an item the app could download: its address and size. */
export interface ArchiveFileChoice {
  url: string
  name: string
  sizeBytes: number
  ext: string
}

const ARCHIVE_VIDEO = /\.(mp4|m4v|webm|ogv)$/i

/**
 * Picks the file of an item to download: the biggest H.264/WebM that fits `maxBytes` (so a 90 MB
 * film is not passed over for its 8 MB thumbnail clip), else the smallest one there is. The
 * item's own listing says which files exist; the search never guesses a name.
 */
export function chooseArchiveFile(identifier: string, json: unknown, maxBytes: number): ArchiveFileChoice | null {
  const files = (json as { files?: ArchiveFile[] } | null)?.files
  if (!Array.isArray(files)) return null
  const candidates: ArchiveFileChoice[] = []
  for (const file of files) {
    const name = file.name ?? ''
    if (!ARCHIVE_VIDEO.test(name) || /_thumb|\.thumbs\/|_sprite|_trailer/i.test(name)) continue
    // Only video files: the listing also carries images and metadata with other extensions.
    if (file.format && /thumbnail|metadata|image|text|json|torrent/i.test(file.format) && !/mpeg4|h\.264|webm|ogg video/i.test(file.format)) continue
    const sizeBytes = Number(file.size ?? 0)
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) continue
    candidates.push({
      name,
      sizeBytes,
      ext: name.slice(name.lastIndexOf('.') + 1).toLowerCase(),
      url: `https://archive.org/download/${encodeURIComponent(identifier)}/${name.split('/').map(encodeURIComponent).join('/')}`,
    })
  }
  if (candidates.length === 0) return null
  const fits = candidates.filter((c) => c.sizeBytes <= maxBytes).sort((a, b) => b.sizeBytes - a.sizeBytes)
  if (fits.length > 0) return fits[0]
  return candidates.sort((a, b) => a.sizeBytes - b.sizeBytes)[0]
}

// -------------------------------------------------------------------- Commons

interface CommonsPage {
  pageid?: number
  title?: string
  index?: number
  imageinfo?: Array<{
    width?: number
    height?: number
    size?: number
    duration?: number
    mime?: string
    mediatype?: string
    url?: string
    thumburl?: string
    descriptionurl?: string
    extmetadata?: Record<string, { value?: string } | undefined>
  }>
}

const VIDEO_MIMES = new Set(['video/webm', 'video/ogg', 'application/ogg', 'video/mp4', 'video/mpeg'])

function commonsTitle(title: string): string {
  return title.replace(/^File:/i, '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_/g, ' ').trim()
}

/** The upload address without the tracking parameters Commons appends. */
function cleanUrl(url: string): string {
  return url.split('?')[0]
}

export function parseCommonsVideos(json: unknown): VideoResult[] {
  const pages = (json as { query?: { pages?: Record<string, CommonsPage> } } | null)?.query?.pages
  if (!pages) return []
  const out: VideoResult[] = []
  const ordered = Object.values(pages).sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
  for (const page of ordered) {
    const info = page.imageinfo?.[0]
    if (!info || !page.pageid || !page.title || !info.url || !info.descriptionurl) continue
    if (info.mediatype !== 'VIDEO' || !info.mime || !VIDEO_MIMES.has(info.mime)) continue
    const meta = info.extmetadata ?? {}
    const license = plainText(meta.LicenseShortName?.value) || plainText(meta.UsageTerms?.value)
    if (!license) continue
    const creator = plainText(meta.Artist?.value) || undefined
    const title = commonsTitle(page.title)
    const licenseUrl = meta.LicenseUrl?.value
    const credit: MediaCredit = {
      title,
      creator,
      license,
      licenseUrl,
      sourceUrl: info.descriptionurl,
      provider: 'commons',
      attribution: attributionLine({ title, creator, license, licenseUrl, sourceUrl: info.descriptionurl }),
    }
    out.push({
      id: `wc:${page.pageid}`,
      provider: 'commons',
      title,
      width: info.width,
      height: info.height,
      durationSec: typeof info.duration === 'number' ? info.duration : undefined,
      sizeBytes: info.size,
      thumbUrl: info.thumburl ? cleanUrl(info.thumburl) : cleanUrl(info.url),
      downloadUrl: cleanUrl(info.url),
      credit,
    })
  }
  return out
}

export { isPublicDomain }
