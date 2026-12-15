import type { IntentRouter, RouteRequest, RouteResult } from '../ports/intent-router'
import { parseMediaCommand } from '../domain/media'
import { extractOpenTarget } from '../domain/open-app'
import { parseOpenUrl } from '../domain/open-url'
import { parseVolumeCommand } from '../domain/volume'

const ABSTAIN: RouteResult = { intent: 'unknown', confidence: 0, abstain: true }

/**
 * The deterministic shortcut: a sentence that starts with an opening verb and names one thing, or
 * that is plainly a volume command. It is only a label, the argument checks still run afterwards.
 * Everything else abstains, so the model (or the chat) decides.
 */
export class RulesIntentRouter implements IntentRouter {
  readonly name = 'rules'

  async route(request: RouteRequest): Promise<RouteResult> {
    const text = request.utterance
    if (parseVolumeCommand(text)) return { intent: 'system_volume', confidence: 1, abstain: false }
    if (parseMediaCommand(text)) return { intent: 'control_media', confidence: 1, abstain: false }
    if (parseOpenUrl(text)?.verbal) return { intent: 'open_url', confidence: 1, abstain: false }
    const target = extractOpenTarget(text)
    if (target?.verbal) return { intent: 'open_application', confidence: 1, abstain: false }
    return ABSTAIN
  }

  async dispose(): Promise<void> {}
}
