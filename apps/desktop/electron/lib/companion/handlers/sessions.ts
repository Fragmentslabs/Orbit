import { BrowserWindow } from 'electron'
import crypto from 'node:crypto'
import { stat as fsStat } from 'node:fs/promises'
import { type SessionStateResponse, type PendingAskState, SESSION_BUSY_ERROR } from '@shared/companion'
import { type SessionInfo, type ChatMessage, type PlanReview, StorageKeys, normalizeOrchestrationPlan } from '@shared/chat'
import { readJson, writeJson, removeJson, listKeys } from '../../storage'
import { searchSessions } from '../../search-sessions'
import { revert as revertSession, revertUncertain as revertUncertainSession, unrevert as unrevertSession } from '../../session/revert'
import { abortSession } from '../../send-dispatch'
import { deleteMediaJournals } from '../../session/media-journal'
import { resolvePieceIds } from '../../companion-pieces'
import { tNow } from '../../i18n'
import { sendResponse } from '../wire'
import { setArchivedState } from '@shared/archive'
import { forkId } from '../ids'
import { mediaBaseUrl, rewriteMessages } from '../media-urls'
import { runningSessionIds } from '../running'
import { getUnread } from '../broadcast'
import { compactSession, continuationBrief } from '../../chat-engine'
import { getMainWindow } from '../../main-window'
import { validCreateProfile } from './agents'
import type { DomainHandler } from './types'

/**
 * Chats of the companion API: list, search, read, create, rename, pin, archive, move, delete, fork and revert.
 */

export const handleSessionsDomain: DomainHandler = async ({ client, ws, requestId, req, deps }) => {
  switch (req.type) {
    case 'sessions:list': {
      const keys = await listKeys('session/')
      const sessions = (
        await Promise.all(keys.map(k => readJson<SessionInfo>(k)))
      ).filter((s): s is SessionInfo => s !== null)
      sessions.sort((a, b) => b.updatedAt - a.updatedAt)

      // Sanitize: what stays out is only the heavy fields (revert carries
      // a diff and discarded messages). The code-mode folders go in: without
      // them the mobile opens every existing chat as if it had no folder
      // associated — and the branch selector, which depends on the directory, disappears.
      const safe = sessions.map(s => ({
        id: s.id,
        title: s.title,
        mode: s.mode,
        pinned: s.pinned,
        archived: s.archived,
        folderId: s.folderId,
        directory: s.directory,
        extraDirectories: s.extraDirectories,
        parentId: s.parentId,
        routineId: s.routineId,
        routineChat: s.routineChat,
        // What kind of chat it is: a fragment's own chat, a specialist (motion, design) or an
        // agent of the person. The phone draws the same icon as the desktop's sidebar from these.
        fragment: s.fragment,
        profile: s.profile,
        artifact: s.artifact,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        orchestration: s.orchestration,
      }))
      sendResponse(ws, requestId, true, safe)
      break
    }

    case 'sessions:search': {
      const hits = await searchSessions(req.query ?? '')
      sendResponse(ws, requestId, true, hits)
      break
    }

    case 'sessions:set-directory': {
      // Same effect as the desktop's worktree selector: the chat's main folder changes
      // (the extra ones stay, unless the request replaces them) and the next turn already runs there. Refused while it runs.
      const session = await readJson<SessionInfo>(StorageKeys.session(req.sessionId))
      if (!session) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.sessionNotFound'))
        break
      }
      if (runningSessionIds().has(req.sessionId)) {
        sendResponse(ws, requestId, false, undefined, SESSION_BUSY_ERROR)
        break
      }
      const stat = await fsStat(req.directory).catch(() => null)
      if (!stat?.isDirectory()) {
        sendResponse(ws, requestId, false, undefined, 'Folder not found')
        break
      }
      session.directory = req.directory
      if (Array.isArray(req.extraDirectories)) {
        const extras: string[] = []
        for (const dir of req.extraDirectories.slice(0, 8)) {
          if (typeof dir !== 'string' || dir === req.directory || extras.includes(dir)) continue
          if ((await fsStat(dir).catch(() => null))?.isDirectory()) extras.push(dir)
        }
        session.extraDirectories = extras
      }
      session.updatedAt = Date.now()
      await writeJson(StorageKeys.session(session.id), session)
      deps.broadcastSessionEvent({ type: 'session', sessionId: session.id, session })
      sendResponse(ws, requestId, true, session)
      break
    }

    case 'session:state': {
      // Plans, reviews and pending requests live outside the messages; without this
      // the mobile only knew them from the live events and lost the cards when
      // reopening the chat — or never saw them, when the request was issued before
      // the phone paired. And it is the same read the desktop does in
      // ensureMessages, so both apps show exactly the same cards.
      const [planReview, plan, pendingAsks] = await Promise.all([
        readJson<PlanReview>(StorageKeys.planReview(req.sessionId)),
        // Legacy plans (Portuguese keys/phase values) are translated at the read edge.
        readJson<unknown>(StorageKeys.orchestration(req.sessionId)).then(normalizeOrchestrationPlan),
        readJson<PendingAskState[]>(StorageKeys.pendingAsks(req.sessionId)),
      ])
      sendResponse(ws, requestId, true, {
        planReview: planReview ?? undefined,
        // A plan dismissed in the chat does not come back as a card — the read is the same as on
        // the desktop, so the mark counts for both apps.
        plan: plan?.dismissed ? undefined : plan ?? undefined,
        pendingAsks: pendingAsks ?? [],
      } satisfies SessionStateResponse)
      break
    }

    case 'sessions:running': {
      // same source as the renderer's IPC 'chat:running': the engine lives in the main,
      // so only it knows what is still running. Without this the phone that
      // connects in the middle of the execution shows the conversation stalled.
      sendResponse(ws, requestId, true, [...runningSessionIds()])
      break
    }

    case 'session:compact': {
      const win = getMainWindow()
      if (!win) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.noMainWindow'))
        break
      }
      sendResponse(ws, requestId, true, await compactSession(win, req.sessionId))
      break
    }

    case 'session:continue': {
      const parent = await readJson<SessionInfo>(StorageKeys.session(req.sessionId))
      const brief = parent ? await continuationBrief(req.sessionId) : null
      if (!parent || !brief) {
        sendResponse(ws, requestId, true, null)
        break
      }
      const now = Date.now()
      // Same shape the app's own "continue in a new chat" writes: the same working folders, no parent
      // link, and the brief as a summary message the model reads as "the conversation so far".
      const child: SessionInfo = {
        id: crypto.randomUUID().replace(/-/g, '').slice(0, 21),
        title: brief.title,
        mode: parent.mode,
        pinned: false,
        archived: false,
        folderId: parent.folderId ?? null,
        directory: parent.directory,
        extraDirectories: parent.extraDirectories,
        createdAt: now,
        updatedAt: now,
      }
      const seed: ChatMessage = {
        id: crypto.randomUUID().replace(/-/g, '').slice(0, 21),
        role: 'assistant',
        summary: true,
        continuation: true,
        parts: [{ id: crypto.randomUUID().replace(/-/g, '').slice(0, 21), type: 'text', text: brief.text, state: 'done' }],
        createdAt: now,
      }
      await writeJson(StorageKeys.session(child.id), child)
      await writeJson(StorageKeys.messages(child.id), [seed])
      deps.forwardChatEvent({ type: 'session', sessionId: child.id, session: child })
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('chat:event', { type: 'session', sessionId: child.id, session: child })
      }
      sendResponse(ws, requestId, true, child)
      break
    }

    case 'sessions:unread': {
      sendResponse(ws, requestId, true, [...getUnread()])
      break
    }

    case 'sessions:mark-read': {
      // The mark lives in the renderer; clearing it there pushes the new list back to everyone.
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('companion:mark-read', { sessionId: req.sessionId })
      }
      sendResponse(ws, requestId, true)
      break
    }

    case 'messages:get': {
      const messages = await readJson<ChatMessage[]>(StorageKeys.messages(req.sessionId)) ?? []
      // Send only the last N messages so as not to overload
      const limit = Math.min(req.limit ?? 50, 100)
      const offset = Math.max(req.offset ?? 0, 0)
      const end = Math.max(messages.length - offset, 0)
      const start = Math.max(end - limit, 0)
      const page = messages.slice(start, end)
      // The mobile does not know orbit-media:// (an Electron scheme — only the
      // streaming and sessions:unrevert rewrote it). Without this, the whole
      // history reaches the app raw and the images never load.
      // A desktop peer keeps the orbit-* addresses: its own main proxies them
      // through the pinned TLS connection (peers/remote-assets.ts), so no signed
      // URL ever crosses the network in plain HTTP.
      const resolved = client.kind === 'desktop' ? page : await resolvePieceIds(page, req.sessionId)
      const rewritten = client.kind === 'desktop' ? page : (rewriteMessages(resolved, mediaBaseUrl(client)) ?? resolved)
      sendResponse(ws, requestId, true, rewritten)
      break
    }

    case 'sessions:create': {
      const now = Date.now()
      const profile = await validCreateProfile(req.profile)
      const session: SessionInfo = {
        id: crypto.randomUUID().replace(/-/g, '').slice(0, 21),
        title:
          req.title ??
          tNow(req.mode === 'chat' ? 'chat.defaultTitle.chat' : 'chat.defaultTitle.code'),
        mode: req.mode,
        pinned: false,
        archived: false,
        folderId: null,
        createdAt: now,
        updatedAt: now,
        ...(profile ? { profile } : {}),
      }
      await writeJson(StorageKeys.session(session.id), session)
      // Notifies the desktop renderer and the other companions
      deps.forwardChatEvent({ type: 'session', sessionId: session.id, session })
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('chat:event', { type: 'session', sessionId: session.id, session })
        }
      }
      sendResponse(ws, requestId, true, session)
      break
    }

    case 'sessions:rename': {
      const session = await readJson<SessionInfo>(StorageKeys.session(req.sessionId))
      if (!session) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.sessionNotFound'))
        break
      }
      const updated: SessionInfo = { ...session, title: req.title, updatedAt: Date.now() }
      await writeJson(StorageKeys.session(updated.id), updated)
      deps.broadcastSessionEvent({ type: 'session', sessionId: updated.id, session: updated })
      sendResponse(ws, requestId, true, updated)
      break
    }

    case 'sessions:pin': {
      const session = await readJson<SessionInfo>(StorageKeys.session(req.sessionId))
      if (!session) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.sessionNotFound'))
        break
      }
      const updated: SessionInfo = { ...session, pinned: req.pinned, updatedAt: Date.now() }
      await writeJson(StorageKeys.session(updated.id), updated)
      deps.broadcastSessionEvent({ type: 'session', sessionId: updated.id, session: updated })
      sendResponse(ws, requestId, true, updated)
      break
    }

    case 'sessions:archive': {
      const session = await readJson<SessionInfo>(StorageKeys.session(req.sessionId))
      if (!session) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.sessionNotFound'))
        break
      }
      const updated: SessionInfo = { ...setArchivedState(session, req.archived), updatedAt: Date.now() }
      await writeJson(StorageKeys.session(updated.id), updated)
      deps.broadcastSessionEvent({ type: 'session', sessionId: updated.id, session: updated })
      sendResponse(ws, requestId, true, updated)
      break
    }

    case 'sessions:move-folder': {
      const session = await readJson<SessionInfo>(StorageKeys.session(req.sessionId))
      if (!session) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.sessionNotFound'))
        break
      }
      const updated: SessionInfo = { ...session, folderId: req.folderId, updatedAt: Date.now() }
      await writeJson(StorageKeys.session(updated.id), updated)
      deps.broadcastSessionEvent({ type: 'session', sessionId: updated.id, session: updated })
      sendResponse(ws, requestId, true, updated)
      break
    }

    case 'sessions:delete': {
      const keys = await listKeys('session/')
      const all = (await Promise.all(keys.map((k) => readJson<SessionInfo>(k)))).filter(
        (s): s is SessionInfo => s !== null,
      )
      // Cascade: deleting an orchestrator aborts and removes its child workers.
      const ids = [req.sessionId, ...all.filter((s) => s.parentId === req.sessionId).map((s) => s.id)]
      for (const id of ids) {
        abortSession(id)
        await removeJson(StorageKeys.session(id))
        await removeJson(StorageKeys.messages(id))
        await removeJson(StorageKeys.planReview(id))
        await removeJson(StorageKeys.specialistOffers(id))
        await deleteMediaJournals(id).catch(() => {})
        deps.broadcastSessionEvent({ type: 'session:deleted', sessionId: id })
      }
      sendResponse(ws, requestId, true)
      break
    }

    case 'sessions:fork': {
      const source = await readJson<SessionInfo>(StorageKeys.session(req.sessionId))
      if (!source) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.sessionNotFound'))
        break
      }
      const allMsgs = (await readJson<ChatMessage[]>(StorageKeys.messages(req.sessionId))) ?? []
      let msgs = allMsgs
      if (req.messageId) {
        const idx = msgs.findIndex((m) => m.id === req.messageId)
        if (idx >= 0) msgs = msgs.slice(0, idx + 1)
      }

      // Title "Original (fork #n)": n = highest existing counter of the same original + 1
      const baseTitle = source.title.replace(/ \(fork #\d+\)$/, '')
      const escaped = baseTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const counterRe = new RegExp(`^${escaped} \\(fork #(\\d+)\\)$`)
      const keys = await listKeys('session/')
      const allSessions = (await Promise.all(keys.map((k) => readJson<SessionInfo>(k)))).filter(
        (s): s is SessionInfo => s !== null,
      )
      const maxFork = allSessions.reduce((max, s) => {
        const match = counterRe.exec(s.title)
        return match ? Math.max(max, Number(match[1])) : max
      }, 0)

      const now = Date.now()
      const fork: SessionInfo = {
        ...source,
        id: forkId(),
        title: `${baseTitle} (fork #${maxFork + 1})`,
        pinned: false,
        createdAt: now,
        updatedAt: now,
      }
      delete fork.parentId
      delete fork.orchestration
      delete fork.revert

      const cloned = msgs.map((m) => ({
        ...m,
        id: forkId(),
        parts: m.parts.map((p) => ({ ...p, id: forkId() })),
      }))

      await writeJson(StorageKeys.session(fork.id), fork)
      await writeJson(StorageKeys.messages(fork.id), cloned)
      deps.broadcastSessionEvent({ type: 'session', sessionId: fork.id, session: fork })
      sendResponse(ws, requestId, true, fork)
      break
    }

    case 'sessions:revert': {
      const revertState = await revertSession(req.sessionId, req.messageId)
      if (revertState !== null) {
        const messages = (await readJson<ChatMessage[]>(StorageKeys.messages(req.sessionId))) ?? []
        // Same rewriting as sessions:unrevert: the reverted message cannot
        // come back with a raw orbit-media:// to the app.
        // Another desktop reads the raw ids itself (same as messages:get).
        const resolved = client.kind === 'desktop' ? messages : await resolvePieceIds(messages, req.sessionId)
        sendResponse(ws, requestId, true, {
          revert: revertState,
          messages: client.kind === 'desktop' ? resolved : (rewriteMessages(resolved, mediaBaseUrl(client)) ?? resolved),
        })
      } else {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.revertFailed'))
      }
      break
    }

    case 'sessions:revertUncertain': {
      // The updated session (revert without the uncertain ones) also arrives through the
      // 'session' event; the response carries the state for the app to apply right away.
      const revertState = await revertUncertainSession(req.sessionId)
      if (revertState) sendResponse(ws, requestId, true, { revert: revertState })
      else sendResponse(ws, requestId, false, undefined, tNow('companion.server.nothingToRevert'))
      break
    }

    case 'sessions:unrevert': {
      const result = await unrevertSession(req.sessionId)
      if (result.done) {
        const messages = (await readJson<ChatMessage[]>(StorageKeys.messages(req.sessionId))) ?? []
        // `result` describes what came back and what stayed intact due to a conflict —
        // the mobile shows the warning when there is a conflict.
        const resolved = client.kind === 'desktop' ? messages : await resolvePieceIds(messages, req.sessionId)
        sendResponse(ws, requestId, true, {
          messages: client.kind === 'desktop' ? resolved : (rewriteMessages(resolved, mediaBaseUrl(client)) ?? resolved),
          result,
        })
      } else {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.nothingToUndo'))
      }
      break
    }

    default:
      return false
  }
  return true
}
