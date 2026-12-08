import * as routines from '../../routines'
import { sendResponse } from '../wire'
import type { DomainHandler } from './types'

/**
 * Routines of the companion API: list, create, update, delete, run, the chat of a run, pruning and generation.
 */

export const handleRoutinesDomain: DomainHandler = async ({ ws, requestId, req }) => {
  switch (req.type) {
    case 'routines:list': {
      const data = await routines.loadAll()
      sendResponse(ws, requestId, true, data)
      break
    }

    case 'routines:create': {
      const routine = await routines.createRoutine(req.input)
      sendResponse(ws, requestId, true, routine)
      break
    }

    case 'routines:update': {
      const routine = await routines.updateRoutineFields(req.id, req.patch)
      if (routine) sendResponse(ws, requestId, true, routine)
      else sendResponse(ws, requestId, false, undefined, 'Routine not found')
      break
    }

    case 'routines:delete': {
      await routines.removeRoutineCompletely(req.id)
      sendResponse(ws, requestId, true)
      break
    }

    case 'routines:run': {
      const sessionId = await routines.runNow(req.id)
      sendResponse(ws, requestId, true, sessionId)
      break
    }

    case 'routines:chat': {
      const session = await routines.chatSession(req.id)
      if (session) sendResponse(ws, requestId, true, session)
      else sendResponse(ws, requestId, false, undefined, 'Routine not found')
      break
    }

    case 'routines:prune-runs': {
      await routines.pruneOrphanRuns(req.sessionIds)
      sendResponse(ws, requestId, true)
      break
    }

    case 'routines:generate': {
      const result = await routines.generateRoutine(
        req.description,
        req.model,
        req.folders,
        req.language,
        req.visionAvailable,
      )
      sendResponse(ws, requestId, true, result)
      break
    }

    default:
      return false
  }
  return true
}
