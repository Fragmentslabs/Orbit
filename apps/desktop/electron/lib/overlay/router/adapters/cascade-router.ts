import type { IntentRouter, RouteRequest, RouteResult } from '../ports/intent-router'

/**
 * Asks each router in order and returns the first answer that does not abstain. Put the cheap,
 * deterministic one first so the model is only woken for what the rules cannot read.
 */
export class CascadeIntentRouter implements IntentRouter {
  readonly name: string

  constructor(private readonly routers: readonly IntentRouter[]) {
    this.name = `cascade(${routers.map((r) => r.name).join('>')})`
  }

  async route(request: RouteRequest): Promise<RouteResult> {
    let last: RouteResult = { intent: 'unknown', confidence: 0, abstain: true }
    for (const router of this.routers) {
      last = await router.route(request)
      if (!last.abstain) return last
    }
    return last
  }

  async dispose(): Promise<void> {
    await Promise.all(this.routers.map((r) => r.dispose()))
  }
}
