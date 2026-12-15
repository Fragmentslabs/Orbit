import type { MediaCredit } from '@shared/media'
import type { Fetcher, LicenseFilter, Orientation } from '../image-search/types'

/**
 * Video search in OPEN sources — the Internet Archive (public-domain archive footage) and
 * Wikimedia Commons. Neither asks for a key, and both state the license of each file, which
 * is what lets a documentary use a clip with the right credit.
 */

export type VideoProvider = 'archive' | 'commons'

export type { Fetcher, LicenseFilter, Orientation }

export interface VideoResult {
  /** Short id the agent uses to import: `ia:<identifier>` or `wc:<pageid>`. */
  id: string
  provider: VideoProvider
  title: string
  width?: number
  height?: number
  durationSec?: number
  /** Size of the file that would be downloaded, when the provider says it. */
  sizeBytes?: number
  /** A frame (or the item's poster) for the contact sheet. */
  thumbUrl: string
  /**
   * The file itself. Commons knows it from the search; the Internet Archive lists its files
   * per item, so it is resolved at import time (see `resolveArchiveFile`).
   */
  downloadUrl?: string
  year?: string
  description?: string
  credit: MediaCredit
}

export interface VideoSearchOptions {
  query: string
  /** How many videos to return (1–12). */
  limit: number
  license: LicenseFilter
  providers: VideoProvider[]
  orientation?: Orientation
  /** Minimum width in px; ignored for the Internet Archive, which does not list it per item. */
  minWidth: number
  /** Drops results longer than this (seconds), when the length is known. */
  maxDurationSec?: number
}

export interface VideoSearchOutcome {
  results: VideoResult[]
  warnings: string[]
}
