import type { Intent } from '../domain/intents'
import type { MediaAction } from '../domain/media'
import type { InstalledApp } from '../domain/open-app'
import type { IntentRouter, RouteRequest, RouteResult } from '../ports/intent-router'
import type { AppCatalog, MediaResult, SystemActions, VolumeState } from '../ports/system-actions'

/** Router with scripted answers: a table of exact sentences, or a default. */
export class FakeIntentRouter implements IntentRouter {
  readonly name = 'fake'
  calls: string[] = []
  disposed = 0

  constructor(
    private readonly table: Record<string, { intent: Intent; confidence: number }> = {},
    private readonly fallback: { intent: Intent; confidence: number } = { intent: 'unknown', confidence: 0.99 },
    private readonly threshold = 0.845,
  ) {}

  async route(request: RouteRequest): Promise<RouteResult> {
    this.calls.push(request.utterance)
    const answer = this.table[request.utterance] ?? this.fallback
    return { ...answer, abstain: answer.confidence < this.threshold }
  }

  async dispose(): Promise<void> {
    this.disposed++
  }
}

export class FakeCatalog implements AppCatalog {
  listed = 0
  constructor(private readonly apps: InstalledApp[]) {}
  async list(): Promise<InstalledApp[]> {
    this.listed++
    return this.apps
  }
}

export function app(name: string, bundleId: string | null = null): InstalledApp {
  return { name, bundleId, path: `/Applications/${name}.app` }
}

/** Records every side effect and never touches the OS. */
export class RecordingActions implements SystemActions {
  calls: string[] = []
  level = 50
  muted = false
  failOpen = false
  failUrl = false
  /** The player controlMedia reports; null = nothing to control. */
  player: string | null = 'Spotify'

  async openApp(target: InstalledApp): Promise<void> {
    this.calls.push(`open:${target.name}`)
    if (this.failOpen) throw new Error('open failed')
  }
  async openUrl(url: string): Promise<void> {
    this.calls.push(`url:${url}`)
    if (this.failUrl) throw new Error('open url failed')
  }
  async controlMedia(action: MediaAction): Promise<MediaResult | null> {
    this.calls.push(`media:${action}`)
    return this.player ? { player: this.player } : null
  }
  async setVolume(level: number): Promise<VolumeState> {
    this.calls.push(`set:${level}`)
    this.level = level
    this.muted = false
    return { level, muted: false }
  }
  async changeVolume(delta: number): Promise<VolumeState> {
    this.calls.push(`change:${delta}`)
    return this.setVolume(Math.min(100, Math.max(0, this.level + delta)))
  }
  async mute(): Promise<VolumeState> {
    this.calls.push('mute')
    this.muted = true
    return { level: this.level, muted: true }
  }
}
