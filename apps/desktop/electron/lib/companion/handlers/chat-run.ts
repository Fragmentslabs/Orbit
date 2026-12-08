import { BrowserWindow } from 'electron'
import { type StatusUpdate, SESSION_BUSY_ERROR } from '@shared/companion'
import { type SessionInfo, type SendMessageInput, type PlanReview, StorageKeys } from '@shared/chat'
import { readJson, writeJson, removeJson, listKeys } from '../../storage'
import { replyOrResume } from '../../ask-resume'
import { abortSession, dispatchSend } from '../../send-dispatch'
import { readAppLanguage } from '../../app-language'
import { approvePlan, rejectPlan, resumePlan } from '../../orchestrator'
import { readPlanFile, deletePlanFile } from '../../plan-file'
import { listCredentialProviders } from '../../auth'
import { getWorkerConfigCache } from '../../companion-http'
import { tNow } from '../../i18n'
import { sendResponse } from '../wire'
import { conductorFromConfig } from '../conductor'
import { runningSessionIds } from '../running'
import type { DomainHandler } from './types'

/**
 * Running a chat from the companion: send, stop, answer the agent, review a plan, approve the orchestration and the status the phone polls.
 */

function countPendingAsks(): number {
  // Rough count via BrowserWindow events
  return 0 // placeholder — the real event comes from the ask-broker
}

export const handleChatRunDomain: DomainHandler = async ({ ws, requestId, req, deps }) => {
  switch (req.type) {
    case 'messages:send': {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.noMainWindow'))
        return true
      }

      const session = await readJson<SessionInfo>(StorageKeys.session(req.sessionId))
      if (!session) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.sessionNotFound'))
        return true
      }

      // Session still running (including between loop iterations and during
      // the orchestra): sending now would abort the turn halfway. Deciding
      // whether the session is free is the main process' job — the status the
      // phone saw may be stale (reconnect, idle between loop iterations).
      if (runningSessionIds().has(req.sessionId)) {
        sendResponse(ws, requestId, false, undefined, SESSION_BUSY_ERROR)
        return true
      }

      // Code-mode folders sent by the app: they persist in the session
      // (same behavior as the desktop, where the send writes the directory).
      if (req.directory && (session.directory !== req.directory ||
          JSON.stringify(session.extraDirectories ?? []) !== JSON.stringify(req.extraDirectories ?? []))) {
        session.directory = req.directory
        session.extraDirectories = req.extraDirectories
        session.updatedAt = Date.now()
        await writeJson(StorageKeys.session(session.id), session)
        deps.broadcastSessionEvent({ type: 'session', sessionId: session.id, session })
      }

      // List connected providers to resolve the model
      const [connected, language] = await Promise.all([
        listCredentialProviders(),
        readAppLanguage(),
      ])

      const input: SendMessageInput = {
        sessionId: req.sessionId,
        text: req.text,
        files: req.files,
        providerId: req.providerId ?? connected[0] ?? 'openai',
        modelId: req.modelId ?? 'gpt-4o',
        mode: session.mode,
        // The phone sends the mode of the global selector (synchronized with the
        // desktop): the turn follows a switch made mid-answer.
        options: req.options?.permissionMode ? { ...req.options, followGlobalPermission: true } : (req.options ?? {}),
        directory: req.directory ?? session.directory,
        extraDirectories: req.extraDirectories ?? session.extraDirectories,
        workerModel: req.workerModel,
        visionModel: req.visionModel,
        // The orchestra conductor is desktop config (Preferences / "+"):
        // the phone does not send it, so it comes from the copy the renderer pushes.
        ...(req.options?.orchestrate ? { orchestratorModel: conductorFromConfig() } : {}),
        loopConfig: req.loopConfig,
        // App language (published by the renderer). Without it the agent falls back to
        // the PROMPT's language — the desktop sends it on every send, and the
        // companion path did not.
        ...(language ? { language } : {}),
      }

      // Same routing as the desktop's chat:send: orchestra, loop or chat, with
      // the mode guards. It used to always leave here as a runChat, so from the
      // phone the orchestra became a plain chat and the loop ran a single turn.
      await dispatchSend(win, input)
      sendResponse(ws, requestId, true)
      break
    }

    case 'chat:abort': {
      // Same shutdown as the desktop: engines + pending requests + session
      // trust. Stopping halfway left the loop spinning.
      abortSession(req.sessionId)
      sendResponse(ws, requestId, true)
      break
    }

    case 'ask:reply': {
      // Same path as the desktop: a live request resolves right away, a card from an
      // execution already finished goes back to the conversation as a message.
      const ok = await replyOrResume(BrowserWindow.getAllWindows()[0] ?? null, req.requestId, req.value)
      sendResponse(ws, requestId, ok)
      break
    }

    case 'plan:read-file': {
      const session = await readJson<SessionInfo>(StorageKeys.session(req.sessionId))
      if (!session?.directory) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.sessionWithoutFolder'))
        break
      }
      const content = await readPlanFile(session.directory)
      sendResponse(ws, requestId, true, content)
      break
    }

    case 'plan:review-accept': {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.noMainWindow'))
        break
      }
      const session = await readJson<SessionInfo>(StorageKeys.session(req.sessionId))
      if (!session) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.sessionNotFound'))
        break
      }
      // The review lives on disk, outside the messages: without writing the
      // "implementing" here, reopening the conversation (in any app) resurrected
      // the acceptance card with the plan already running. It is the same as
      // the renderer's acceptPlanReview does when the acceptance comes from the desktop.
      const aceito: PlanReview = {
        status: 'implementing',
        messageId: req.messageId,
        permissionMode: req.permissionMode,
      }
      await writeJson(StorageKeys.planReview(req.sessionId), aceito)
      deps.broadcastSessionEvent({ type: 'plan:review', sessionId: req.sessionId, review: aceito })

      // Sends a new implementation message (same logic as the desktop)
      const canOrchestrate = req.orchestrate && session.mode === 'code'
      const input: SendMessageInput = {
        sessionId: req.sessionId,
        text: 'Implemente o plano acima.',
        providerId: req.providerId ?? 'openai',
        modelId: req.modelId ?? 'gpt-4o',
        mode: session.mode,
        options: {
          planReview: { status: 'implementing', messageId: req.messageId, permissionMode: req.permissionMode },
          permissionMode: req.permissionMode,
          ...(canOrchestrate ? { orchestrate: {}, loop: true, subagents: true, plan: undefined } : {}),
        },
        directory: session.directory,
        extraDirectories: session.extraDirectories,
      }
      // Through the router: on the desktop the acceptance goes through sendMessage → chat:send,
      // so the same guards (and loop mode) have to count here.
      await dispatchSend(win, input)
      sendResponse(ws, requestId, true)
      break
    }

    case 'plan:review-reject': {
      const session = await readJson<SessionInfo>(StorageKeys.session(req.sessionId))
      if (session?.directory) {
        await deletePlanFile(session.directory)
      }
      await removeJson(StorageKeys.planReview(req.sessionId))
      // Notifies the renderer AND the other companions — refusing on one phone
      // has to take the card off the desktop and off any other paired device.
      deps.broadcastSessionEvent({
        type: 'plan:review',
        sessionId: req.sessionId,
        review: { status: 'rejected', messageId: '' },
      })
      sendResponse(ws, requestId, true)
      break
    }

    case 'plan:review-revise': {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.noMainWindow'))
        break
      }
      const session = await readJson<SessionInfo>(StorageKeys.session(req.sessionId))
      if (!session) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.sessionNotFound'))
        break
      }
      const review: PlanReview = {
        status: 'revising',
        messageId: req.messageId,
        permissionMode: req.permissionMode,
      }
      await writeJson(StorageKeys.planReview(req.sessionId), review)
      deps.broadcastSessionEvent({ type: 'plan:review', sessionId: req.sessionId, review: review })
      const input: SendMessageInput = {
        sessionId: req.sessionId,
        text: req.feedback,
        providerId: req.providerId ?? 'openai',
        modelId: req.modelId ?? 'gpt-4o',
        mode: session.mode,
        options: {
          planReview: review,
          permissionMode: req.permissionMode,
        },
        directory: session.directory,
        extraDirectories: session.extraDirectories,
      }
      await dispatchSend(win, input)
      sendResponse(ws, requestId, true)
      break
    }

    case 'orchestration:approve': {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.noMainWindow'))
        break
      }
      await approvePlan(win, req.sessionId, req.planId, req.taskIds)
      sendResponse(ws, requestId, true)
      break
    }

    case 'orchestration:reject': {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.noMainWindow'))
        break
      }
      await rejectPlan(win, req.sessionId)
      sendResponse(ws, requestId, true)
      break
    }

    case 'orchestration:resume': {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.noMainWindow'))
        break
      }
      const session = await readJson<SessionInfo>(StorageKeys.session(req.sessionId))
      if (!session?.directory) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.sessionNotFound'))
        break
      }
      // Same door as the desktop card: the models and settings the plan runs with come
      // from the worker config the desktop already holds (resumePlan keeps the plan's own).
      const cfg = getWorkerConfigCache()
      await resumePlan(win, {
        sessionId: req.sessionId,
        text: '',
        providerId: req.providerId ?? 'openai',
        modelId: req.modelId ?? 'gpt-4o',
        mode: 'code',
        options: { followGlobalPermission: true },
        directory: session.directory,
        extraDirectories: session.extraDirectories,
        workerModel: cfg.workerModel
          ? { ...cfg.workerModel, reasoning: cfg.workerReasoning ?? undefined }
          : undefined,
        orchestratorModel: cfg.orchestratorModel
          ? { ...cfg.orchestratorModel, reasoning: cfg.orchestratorReasoning ?? undefined }
          : undefined,
      })
      sendResponse(ws, requestId, true)
      break
    }

    case 'status:get': {
      const keys = await listKeys('session/')
      const pendingAsksCount = countPendingAsks()
      const status: StatusUpdate = {
        type: 'status:update',
        online: true,
        activeSessions: keys.length,
        pendingAsks: pendingAsksCount,
        uptime: process.uptime(),
      }
      sendResponse(ws, requestId, true, status)
      break
    }

    default:
      return false
  }
  return true
}
