import * as pipelineApi from '../../pipeline'
import { tNow } from '../../i18n'
import { sendResponse } from '../wire'
import type { DomainHandler } from './types'

/**
 * The pipeline of the companion API: boards, projects, tasks, deliveries, integration and merge.
 */

export const handlePipelineDomain: DomainHandler = async ({ ws, requestId, req }) => {
  switch (req.type) {
    case 'pipeline:list': {
      const [data, templates] = await Promise.all([pipelineApi.loadAll(), pipelineApi.listTemplates()])
      sendResponse(ws, requestId, true, { ...data, templates })
      break
    }

    case 'pipeline:create': {
      const created = await pipelineApi.createPipeline(req.input)
      sendResponse(ws, requestId, true, created)
      break
    }

    case 'pipeline:update': {
      const updated = await pipelineApi.updatePipeline(req.id, req.patch)
      if (updated) sendResponse(ws, requestId, true, updated)
      else sendResponse(ws, requestId, false, undefined, tNow('companion.server.pipelineNotFound'))
      break
    }

    case 'pipeline:delete': {
      await pipelineApi.removePipeline(req.id)
      sendResponse(ws, requestId, true)
      break
    }

    case 'pipeline:create-project': {
      const project = await pipelineApi.createProject(req.name, req.folders)
      sendResponse(ws, requestId, true, project)
      break
    }

    case 'pipeline:update-project': {
      const project = await pipelineApi.updateProject(req.id, req.patch)
      if (project) sendResponse(ws, requestId, true, project)
      else sendResponse(ws, requestId, false, undefined, tNow('companion.server.projectNotFound'))
      break
    }

    case 'pipeline:create-task': {
      const task = await pipelineApi.createTask(req.input)
      sendResponse(ws, requestId, true, task)
      break
    }

    case 'pipeline:update-task': {
      // A dependency cycle is rejected in the main process — the message goes back to the app.
      try {
        const task = await pipelineApi.updateTaskFields(req.pipelineId, req.taskId, req.patch)
        if (task) sendResponse(ws, requestId, true, task)
        else sendResponse(ws, requestId, false, undefined, tNow('companion.server.taskNotFound'))
      } catch (err) {
        sendResponse(ws, requestId, false, undefined, (err as Error).message)
      }
      break
    }

    case 'pipeline:delete-task': {
      await pipelineApi.removeTask(req.pipelineId, req.taskId)
      sendResponse(ws, requestId, true)
      break
    }

    case 'pipeline:start-task': {
      await pipelineApi.startTask(req.pipelineId, req.taskId, req.phase ?? 0)
      sendResponse(ws, requestId, true)
      break
    }

    case 'pipeline:pause-task': {
      await pipelineApi.pauseTask(req.pipelineId, req.taskId)
      sendResponse(ws, requestId, true)
      break
    }

    case 'pipeline:resume-task': {
      await pipelineApi.resumeTask(req.pipelineId, req.taskId)
      sendResponse(ws, requestId, true)
      break
    }

    case 'pipeline:toggle-queue': {
      if (req.enabled) pipelineApi.enableQueue(req.pipelineId)
      else pipelineApi.disableQueue(req.pipelineId)
      sendResponse(ws, requestId, true, req.enabled)
      break
    }

    case 'pipeline:has-git':
      sendResponse(ws, requestId, true, await pipelineApi.hasGit(req.folder))
      break

    case 'pipeline:deliveries':
      sendResponse(ws, requestId, true, await pipelineApi.listDeliveries(req.pipelineId))
      break

    case 'pipeline:integration':
      sendResponse(ws, requestId, true, await pipelineApi.integrationStatus(req.pipelineId))
      break

    case 'pipeline:destinations':
      sendResponse(ws, requestId, true, await pipelineApi.destinationBranches(req.pipelineId))
      break

    case 'pipeline:merge':
      sendResponse(ws, requestId, true, await pipelineApi.mergeIntegration(req.pipelineId, req.destination))
      break

    case 'pipeline:commit-integration':
      sendResponse(ws, requestId, true, await pipelineApi.commitIntegration(req.pipelineId))
      break

    case 'pipeline:retry-integration':
      await pipelineApi.retryIntegration(req.pipelineId, req.taskId)
      sendResponse(ws, requestId, true)
      break

    case 'pipeline:archive-completed':
      sendResponse(ws, requestId, true, await pipelineApi.archiveCompleted(req.pipelineId))
      break

    case 'pipeline:delete-delivery':
      await pipelineApi.deleteDelivery(req.pipelineId, req.deliveryId)
      sendResponse(ws, requestId, true)
      break

    case 'pipeline:reopen-task':
      sendResponse(ws, requestId, true, await pipelineApi.reopenTask(req.pipelineId, req.taskId))
      break

    case 'pipeline:task-diff': {
      const task = (await pipelineApi.listTasks(req.pipelineId)).find((t) => t.id === req.taskId)
      sendResponse(ws, requestId, true, task ? await pipelineApi.archivedTaskDiff(req.pipelineId, task) : null)
      break
    }

    case 'pipeline:remove-task-image':
      sendResponse(ws, requestId, true, await pipelineApi.removeTaskImage(req.pipelineId, req.taskId, req.url))
      break

    case 'pipeline:plan-tasks':
      sendResponse(ws, requestId, true, await pipelineApi.planTasks(req.pipelineId, req.request))
      break

    case 'pipeline:create-planned':
      sendResponse(ws, requestId, true, await pipelineApi.createPlannedTasks(req.pipelineId, req.tasks))
      break

    case 'pipeline:save-template': {
      const templates = await pipelineApi.saveTemplate(req.template)
      sendResponse(ws, requestId, true, templates)
      break
    }

    default:
      return false
  }
  return true
}
