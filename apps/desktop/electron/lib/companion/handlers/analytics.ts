import { computeAnalytics } from '../../analytics'
import { summarizeWork } from '../../usage-summary'
import { sendResponse } from '../wire'
import type { DomainHandler } from './types'

/**
 * Usage analytics of the companion API (the summary and the written work summary).
 */

export const handleAnalyticsDomain: DomainHandler = async ({ client, ws, requestId, req }) => {
  switch (req.type) {
    case 'analytics:summary': {
      const range = req.range ?? '7d'
      // The phone gets the compact summary unless its usage screen asks for the detailed one
      // (deltas, sessions). A desktop shows the same Usage page as the app, so it always gets
      // the detailed one (and may filter by mode).
      const analytics = await computeAnalytics(
        range,
        client.kind === 'desktop'
          ? { detailed: true, mode: req.mode }
          : req.detailed
            ? { detailed: true }
            : undefined,
      )
      sendResponse(ws, requestId, true, analytics)
      break
    }

    case 'analytics:summarize': {
      // The usage page's "what was done": runs on THIS machine's aux model.
      sendResponse(ws, requestId, true, await summarizeWork(req.input))
      break
    }

    default:
      return false
  }
  return true
}
