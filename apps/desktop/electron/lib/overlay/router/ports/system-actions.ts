import type { MediaAction } from '../domain/media'
import type { InstalledApp } from '../domain/open-app'

/** Lists what is installed. One adapter per platform. */
export interface AppCatalog {
  list(): Promise<InstalledApp[]>
}

export interface MediaResult {
  /** The player that received the command ("Spotify", "Music"...). */
  readonly player: string
}

export interface VolumeState {
  /** 0..100 after the action. */
  readonly level: number
  readonly muted: boolean
}

/**
 * The side effects the router may cause. The set is closed on purpose: every method takes an
 * already validated argument and runs a fixed OS call, never a string a model or a person wrote.
 */
export interface SystemActions {
  openApp(app: InstalledApp): Promise<void>
  /** Opens an address that `validateWebUrl` already accepted (http or https only) in the default browser. */
  openUrl(url: string): Promise<void>
  /**
   * Sends play/pause/next/previous to the one media player that can be addressed reliably, and says
   * which. `null` when there is no such player (none running, or two idle ones): nothing was sent and
   * the caller leaves the sentence to the chat.
   */
  controlMedia(action: MediaAction): Promise<MediaResult | null>
  setVolume(level: number): Promise<VolumeState>
  changeVolume(delta: number): Promise<VolumeState>
  mute(): Promise<VolumeState>
}
