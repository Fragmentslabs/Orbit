import { list as listMemories, update as updateMemory, remove as removeMemory, promote as promoteMemory, getFull as getMemoryFull, save as saveMemory, link as linkMemories } from '../../memory/service'
import { tNow } from '../../i18n'
import { sendResponse } from '../wire'
import type { DomainHandler } from './types'

/**
 * Memories of the companion API: list, create, edit, delete, promote, link and read a memory's document.
 */

export const handleMemoryDomain: DomainHandler = async ({ ws, requestId, req }) => {
  switch (req.type) {
    case 'memory:list': {
      const memories = await listMemories()
      sendResponse(ws, requestId, true, memories)
      break
    }

    case 'memory:update': {
      const updated = await updateMemory(req.id, req.patch)
      if (updated) sendResponse(ws, requestId, true, updated)
      else sendResponse(ws, requestId, false, undefined, tNow('companion.server.memoryNotFound'))
      break
    }

    case 'memory:delete': {
      await removeMemory(req.id)
      sendResponse(ws, requestId, true)
      break
    }

    case 'memory:promote': {
      const promoted = await promoteMemory(req.id)
      if (promoted) sendResponse(ws, requestId, true, promoted)
      else sendResponse(ws, requestId, false, undefined, tNow('companion.server.memoryCannotPromote'))
      break
    }

    case 'memory:create': {
      const created = await saveMemory(req.input)
      sendResponse(ws, requestId, true, created)
      break
    }

    case 'memory:link': {
      sendResponse(ws, requestId, true, await linkMemories(req.sourceId, req.targetId))
      break
    }

    case 'memory:doc': {
      const full = await getMemoryFull(req.id)
      if (full) sendResponse(ws, requestId, true, full.document)
      else sendResponse(ws, requestId, false, undefined, tNow('companion.server.memoryNotFound'))
      break
    }

    default:
      return false
  }
  return true
}
