import { BrowserWindow } from 'electron'
import { type SessionInfo, type FolderInfo, StorageKeys } from '@shared/chat'
import { setArchivedState } from '@shared/archive'
import { readJson, writeJson, listKeys } from '../../storage'
import { folderCreateRemote, folderGitInfo, folderInitStatus, type FolderDeps } from '../../companion-folders'
import { createRemoteRepo } from '../../github-repo'
import { getInitStatus } from '../../project-init'
import { tNow } from '../../i18n'
import { sendResponse } from '../wire'
import { forkId } from '../ids'
import type { DomainHandler } from './types'

/**
 * Chat folders of the companion API: list, create, rename, pin, archive, delete, the sidebar organizer and the project folder status.
 */

export const handleFoldersDomain: DomainHandler = async ({ ws, requestId, req, deps }) => {
  switch (req.type) {
    case 'folders:init-status':
    case 'folders:git-info':
    case 'folders:create-remote': {
      // Project card of the phone: same checks and the same GitHub flow as the desktop's
      // card/dialog (init:status, git:createRemoteRepo). See companion-folders.ts.
      const deps: FolderDeps = { initStatus: getInitStatus, createRemoteRepo }
      try {
        const data =
          req.type === 'folders:init-status'
            ? await folderInitStatus(req.directory, deps)
            : req.type === 'folders:git-info'
              ? await folderGitInfo(req.directory)
              : await folderCreateRemote(req, deps)
        sendResponse(ws, requestId, true, data)
      } catch (err) {
        sendResponse(ws, requestId, false, undefined, (err as Error).message)
      }
      break
    }

    case 'folders:list': {
      const folders = (await readJson<FolderInfo[]>(StorageKeys.folders)) ?? []
      sendResponse(ws, requestId, true, folders)
      break
    }

    case 'folders:create': {
      const folders = (await readJson<FolderInfo[]>(StorageKeys.folders)) ?? []
      const folder: FolderInfo = {
        id: forkId(),
        name: req.name,
        mode: req.mode,
        pinned: false,
        archived: false,
        createdAt: Date.now(),
      }
      const next = [...folders, folder]
      await writeJson(StorageKeys.folders, next)
      deps.broadcastSessionEvent({ type: 'folders', folders: next })
      sendResponse(ws, requestId, true, folder)
      break
    }

    case 'folders:rename': {
      const folders = (await readJson<FolderInfo[]>(StorageKeys.folders)) ?? []
      const next = folders.map((f) => (f.id === req.folderId ? { ...f, name: req.name } : f))
      await writeJson(StorageKeys.folders, next)
      deps.broadcastSessionEvent({ type: 'folders', folders: next })
      sendResponse(ws, requestId, true, next)
      break
    }

    case 'folders:pin': {
      const folders = (await readJson<FolderInfo[]>(StorageKeys.folders)) ?? []
      const next = folders.map((f) => (f.id === req.folderId ? { ...f, pinned: req.pinned } : f))
      await writeJson(StorageKeys.folders, next)
      deps.broadcastSessionEvent({ type: 'folders', folders: next })
      sendResponse(ws, requestId, true, next)
      break
    }

    case 'folders:archive': {
      const folders = (await readJson<FolderInfo[]>(StorageKeys.folders)) ?? []
      const next = folders.map((f) => (f.id === req.folderId ? { ...f, archived: req.archived } : f))
      await writeJson(StorageKeys.folders, next)

      // The chats of the folder follow its state — the same cascade as the
      // desktop's toggleFolderArchive: whoever is already in the target state is not
      // touched (nor re-emitted), and updatedAt is not changed so the chat does not
      // jump around in the ordering by activity.
      const keys = await listKeys('session/')
      const sessions = (await Promise.all(keys.map((k) => readJson<SessionInfo>(k)))).filter(
        (s): s is SessionInfo => s !== null,
      )
      for (const s of sessions) {
        if (s.folderId !== req.folderId || s.archived === req.archived) continue
        const updated = setArchivedState(s, req.archived)
        await writeJson(StorageKeys.session(updated.id), updated)
        deps.broadcastSessionEvent({ type: 'session', sessionId: updated.id, session: updated })
      }

      deps.broadcastSessionEvent({ type: 'folders', folders: next })
      sendResponse(ws, requestId, true, next)
      break
    }

    case 'folders:delete': {
      const folders = (await readJson<FolderInfo[]>(StorageKeys.folders)) ?? []
      const next = folders.filter((f) => f.id !== req.folderId)
      await writeJson(StorageKeys.folders, next)

      // Sessions of the removed folder go back to the root
      const keys = await listKeys('session/')
      const sessions = (await Promise.all(keys.map((k) => readJson<SessionInfo>(k)))).filter(
        (s): s is SessionInfo => s !== null,
      )
      for (const s of sessions) {
        if (s.folderId === req.folderId) {
          const updated: SessionInfo = { ...s, folderId: null, updatedAt: Date.now() }
          await writeJson(StorageKeys.session(updated.id), updated)
          deps.broadcastSessionEvent({ type: 'session', sessionId: updated.id, session: updated })
        }
      }

      deps.broadcastSessionEvent({ type: 'folders', folders: next })
      sendResponse(ws, requestId, true, next)
      break
    }

    case 'sidebar:organize': {
      // Reorganizing touches the map of automatic folders, which lives in the
      // renderer's localStorage — so the renderer is what runs it, through the same
      // path as 'models:select'. That way desktop and mobile run
      // literally the same function.
      const windows = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
      if (windows.length === 0) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.noDesktopWindow'))
        break
      }
      for (const win of windows) win.webContents.send('companion:organize-sidebar')
      sendResponse(ws, requestId, true)
      break
    }

    default:
      return false
  }
  return true
}
