import type { OverlaySettings } from '@shared/overlay'
import { CascadeIntentRouter } from './adapters/cascade-router'
import { MmbertOnnxRouter } from './adapters/mmbert-onnx-router'
import { RulesIntentRouter } from './adapters/rules-router'
import { buildIndex, routeUtterance, type ResultLine, type RouteDeps, type RouteOutcome } from './application/route-utterance'
import type { AppIndex } from './domain/open-app'
import type { IntentRouter, RouteRequest, RouteResult } from './ports/intent-router'
import type { AppCatalog, SystemActions } from './ports/system-actions'

/** The model is released after this long without a request. */
export const ROUTER_IDLE_UNLOAD_MS = 5 * 60 * 1000
/** The installed-apps index is rebuilt after this long (apps come and go rarely). */
export const APP_INDEX_TTL_MS = 10 * 60 * 1000

export interface RouterServiceDeps {
  readonly settings: () => Pick<OverlaySettings, 'router' | 'permission'>
  /** Where the model lives, or null when it is not installed (rules still run). */
  readonly modelDir: () => string | null
  readonly model: { readonly temperature: number; readonly threshold: number; readonly maxTokens: number }
  /** Null on a platform with no adapters yet: the router then never handles anything. */
  readonly platform: { catalog: AppCatalog; actions: SystemActions } | null
  readonly isDenied: RouteDeps['isDenied']
  /** Turns a result into the one line of the panel (i18n lives outside this folder). */
  readonly format: (line: ResultLine) => string
  readonly log: (message: string) => void
  readonly idleMs?: number
  readonly now?: () => number
  readonly rss?: () => number
  /** Test seam: replaces the real model adapter. */
  readonly createModelRouter?: (modelDir: string) => IntentRouter
}

export type RouterAnswer = { handled: false } | { handled: true; text: string; ok: boolean }

/**
 * Orchestrates the local router for the overlay: setting gate, lazy model, idle unload, app index
 * cache and the one log line per decision. It holds no model while idle and nothing at all while the
 * setting is off.
 */
export class OverlayRouterService {
  private model: IntentRouter | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private index: { at: number; value: Promise<AppIndex> } | null = null
  private readonly rules = new RulesIntentRouter()

  constructor(private readonly deps: RouterServiceDeps) {}

  get modelLoaded(): boolean {
    return this.model !== null
  }

  async handle(utterance: string, context?: RouteRequest['context']): Promise<RouterAnswer> {
    const settings = this.deps.settings()
    if (!settings.router || !this.deps.platform) return { handled: false }
    const now = this.deps.now ?? Date.now
    const started = now()
    const outcome = await routeUtterance(
      utterance,
      {
        router: new CascadeIntentRouter([this.rules, this.managedModel()]),
        catalog: this.deps.platform.catalog,
        actions: this.deps.platform.actions,
        permission: settings.permission,
        isDenied: this.deps.isDenied,
        minConfidence: this.deps.model.threshold,
        index: () => this.appIndex(now()),
      },
      context,
    )
    this.log(outcome, now() - started)
    return outcome.handled ? { handled: true, text: this.deps.format(outcome.line), ok: outcome.ok } : { handled: false }
  }

  /** Releases the model now (setting turned off, app quitting). */
  async unload(): Promise<void> {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    const model = this.model
    this.model = null
    this.index = null
    await model?.dispose().catch(() => undefined)
  }

  private managedModel(): IntentRouter {
    const abstain: RouteResult = { intent: 'unknown', confidence: 0, abstain: true }
    return {
      name: 'model',
      route: async (request) => {
        const dir = this.deps.modelDir()
        if (!dir) return abstain
        if (!this.model) {
          this.model =
            this.deps.createModelRouter?.(dir) ??
            new MmbertOnnxRouter({ modelDir: dir, temperature: this.deps.model.temperature, threshold: this.deps.model.threshold, maxTokens: this.deps.model.maxTokens })
        }
        try {
          return await this.model.route(request)
        } finally {
          this.armIdleUnload()
        }
      },
      dispose: () => this.unload(),
    }
  }

  private armIdleUnload(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => void this.unload(), this.deps.idleMs ?? ROUTER_IDLE_UNLOAD_MS)
    this.idleTimer.unref?.()
  }

  private appIndex(now: number): Promise<AppIndex> {
    if (this.index && now - this.index.at < APP_INDEX_TTL_MS) return this.index.value
    const value = buildIndex(this.deps.platform!.catalog)
    this.index = { at: now, value }
    value.catch(() => {
      if (this.index?.value === value) this.index = null
    })
    return value
  }

  private log(outcome: RouteOutcome, ms: number): void {
    const rssMb = this.deps.rss ? Math.round(this.deps.rss() / 1048576) : null
    const parts = [
      `intent=${outcome.intent ?? '-'}`,
      `conf=${outcome.confidence === undefined ? '-' : outcome.confidence.toFixed(3)}`,
      outcome.handled ? `route=fast ok=${outcome.ok}` : `route=chat reason=${outcome.reason}`,
      `ms=${Math.round(ms)}`,
      `model=${this.model ? 'loaded' : 'unloaded'}`,
      ...(rssMb === null ? [] : [`rss=${rssMb}MB`]),
    ]
    this.deps.log(`[overlay-router] ${parts.join(' ')}`)
  }
}
