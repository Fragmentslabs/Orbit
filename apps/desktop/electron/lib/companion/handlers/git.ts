import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import os from 'node:os'
import nodePath from 'node:path'
import { readdir, stat as fsStat } from 'node:fs/promises'
import type { BranchesResponse } from '@shared/companion'
import { handleGitRequest } from '../../companion-git'
import { createChatWorktree, listWorktrees, removeChatWorktree } from '../../worktrees/service'
import { tNow } from '../../i18n'
import { sendResponse } from '../wire'
import type { DomainHandler } from './types'

/**
 * Git, worktrees and the folder picker of the companion API: everything that reads or changes a
 * repository or lists directories of THIS machine on behalf of a client (the phone or a paired
 * desktop). It answers only the requests below; the others fall through to the next domain.
 */

const execFileAsync = promisify(execFile)

/** The starting points of the folder picker: `/` (or the drives on Windows) and the mounted volumes on macOS. */
async function listFsRoots(): Promise<{ name: string; path: string }[]> {
  if (process.platform === 'win32') {
    const found: { name: string; path: string }[] = []
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      const drive = `${letter}:\\`
      try {
        await fsStat(drive)
        found.push({ name: `${letter}:`, path: drive })
      } catch {
        /* not mounted */
      }
    }
    return found
  }
  const roots = [{ name: '/', path: '/' }]
  if (process.platform === 'darwin') {
    try {
      for (const e of await readdir('/Volumes', { withFileTypes: true })) {
        if (!e.name.startsWith('.')) roots.push({ name: e.name, path: nodePath.join('/Volumes', e.name) })
      }
    } catch {
      /* no volumes */
    }
  }
  return roots
}

export const handleGitDomain: DomainHandler = async ({ ws, requestId, req }) => {
  switch (req.type) {
      case 'git:branches': {
        // Same commands as the desktop's ipcMain 'git:branches'.
        try {
          const [list, current] = await Promise.all([
            execFileAsync('git', ['branch', '--list', '--format=%(refname:short)'], { cwd: req.directory }),
            execFileAsync('git', ['branch', '--show-current'], { cwd: req.directory }),
          ])
          sendResponse(ws, requestId, true, {
            branches: list.stdout.trim().split('\n').filter(Boolean),
            current: current.stdout.trim(),
          } satisfies BranchesResponse)
        } catch (err) {
          sendResponse(ws, requestId, false, undefined, (err as Error).message)
        }
        break
      }

      case 'git:checkout': {
        try {
          await execFileAsync('git', ['checkout', req.branch], { cwd: req.directory })
          sendResponse(ws, requestId, true)
        } catch (err) {
          // Dirty tree: git refuses and its message is what the app shows,
          // the same as on the desktop — we do not force a checkout over the changes.
          sendResponse(ws, requestId, false, undefined, (err as Error).message)
        }
        break
      }

      case 'git:status':
      case 'git:diff':
      case 'git:create-branch':
      case 'git:log':
      case 'git:commit-diff':
      case 'git:info':
      case 'git:commit':
      case 'git:init':
      case 'git:pull':
      case 'git:push': {
        try {
          sendResponse(ws, requestId, true, await handleGitRequest(req))
        } catch (err) {
          sendResponse(ws, requestId, false, undefined, (err as Error).message)
        }
        break
      }

      case 'worktree:list': {
        // The same service as the desktop's selector and the agent's worktree_* tools.
        try {
          sendResponse(ws, requestId, true, await listWorktrees(req.folder))
        } catch (err) {
          sendResponse(ws, requestId, false, undefined, (err as Error).message)
        }
        break
      }

      case 'worktree:create': {
        try {
          const name = req.name?.trim()
          if (!name) throw new Error('The worktree needs a name')
          sendResponse(ws, requestId, true, await createChatWorktree({ folder: req.folder, name, base: req.base }))
        } catch (err) {
          sendResponse(ws, requestId, false, undefined, (err as Error).message)
        }
        break
      }

      case 'worktree:remove': {
        try {
          await removeChatWorktree({ folder: req.folder, path: req.path, deleteBranch: req.deleteBranch })
          sendResponse(ws, requestId, true)
        } catch (err) {
          sendResponse(ws, requestId, false, undefined, (err as Error).message)
        }
        break
      }

      case 'fs:list-dirs': {
        // Desktop folder navigation for the app's selector (code mode).
        // It only lists DIRECTORIES (never file contents) and requires auth.
        const target = nodePath.resolve(req.path ?? os.homedir())
        const showHidden = req.hidden === true
        try {
          const entries = await readdir(target, { withFileTypes: true })
          const dirs = entries
            .filter((e) => e.isDirectory() && e.name !== 'node_modules' && (showHidden || !e.name.startsWith('.')))
            .map((e) => ({ name: e.name, path: nodePath.join(target, e.name) }))
            .sort((a, b) => a.name.localeCompare(b.name))
          const parent = nodePath.dirname(target)
          sendResponse(ws, requestId, true, {
            path: target,
            parent: parent !== target ? parent : null,
            dirs,
            home: os.homedir(),
            roots: await listFsRoots(),
          })
        } catch (err) {
          sendResponse(ws, requestId, false, undefined, tNow('companion.server.listFailed', { error: (err as Error).message }))
        }
        break
      }
    default:
      return false
  }
  return true
}
