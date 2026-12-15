import type { InstalledApp } from '../domain/open-app'

/** Lists what is installed. One adapter per platform. */
export interface AppCatalog {
  list(): Promise<InstalledApp[]>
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
  setVolume(level: number): Promise<VolumeState>
  changeVolume(delta: number): Promise<VolumeState>
  mute(): Promise<VolumeState>
}
