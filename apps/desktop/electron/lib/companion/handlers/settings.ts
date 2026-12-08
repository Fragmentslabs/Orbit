import { BrowserWindow } from 'electron'
import type { ProvidersSnapshotResponse } from '@shared/companion'
import { StorageKeys } from '@shared/chat'
import { readJson } from '../../storage'
import { getCatalog } from '../../catalog'
import { getModelsSnapshot } from '../../models'
import { listCredentialProviders } from '../../auth'
import { listCustomProviders } from '../../custom-providers'
import { tNow } from '../../i18n'
import { buildSyncSnapshot } from '../../sync-snapshot'
import { sendResponse } from '../wire'
import type { DomainHandler } from './types'

/**
 * Per-chat and app settings the phone drives: model, rotation, input modes, tools, reasoning, permission, worker config, preferences, the message queue, the catalog and the providers.
 */

export const handleSettingsDomain: DomainHandler = async ({ ws, requestId, req, deps }) => {
  switch (req.type) {
    case 'models:list': {
      const snapshot = await getModelsSnapshot()
      sendResponse(ws, requestId, true, snapshot)
      break
    }

    case 'models:select': {
      // The model selection is made in the renderer (localStorage) — for the
      // companion, we broadcast an event so the renderer updates. The
      // sessionId makes the choice count per chat (session override); without
      // it, it counts for the draft/new chat + the global default.
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('companion:model-select', {
            providerId: req.providerId,
            modelId: req.modelId,
            sessionId: req.sessionId ?? null,
          })
        }
      }
      sendResponse(ws, requestId, true)
      break
    }

    case 'rotation:select': {
      // Mirror of models:select: the rotations live in the renderer
      // (localStorage), so the choice made on the phone is applied there — and
      // from there it goes back to every companion through the broadcast.
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('companion:rotation-select', {
            rotationId: req.rotationId ?? null,
            sessionId: req.sessionId ?? null,
          })
        }
      }
      sendResponse(ws, requestId, true)
      break
    }

    case 'rotation:set': {
      // Rotation CRUD done on the phone: it sends the whole list for the
      // renderer to persist (source of truth), like prefs:set.
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('companion:rotation-set', { rotations: req.rotations ?? [] })
        }
      }
      sendResponse(ws, requestId, true)
      break
    }

    case 'sync:get': {
      sendResponse(ws, requestId, true, buildSyncSnapshot({ queues: deps.messageQueue(), appPrefs: deps.appPreferences() }))
      break
    }

    case 'queue:get': {
      sendResponse(ws, requestId, true, deps.messageQueue())
      break
    }

    case 'queue:op': {
      // The queue lives in the renderer (it is the one that sends the next item): the
      // operation goes there, and the resulting queue comes back to everyone through
      // 'queue:change'.
      const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
      if (wins.length === 0) {
        sendResponse(ws, requestId, false, undefined, tNow('companion.server.noMainWindow'))
        return true
      }
      for (const win of wins) win.webContents.send('companion:queue-op', req.op)
      sendResponse(ws, requestId, true)
      break
    }

    case 'modes:select': {
      // Mirror of models:select: the per-chat modes live in the renderer
      // (localStorage), so the choice made on the phone is applied there — and
      // from there it goes back to every companion through the broadcast.
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('companion:mode-select', {
            mode: req.mode,
            value: req.value,
            sessionId: req.sessionId ?? null,
          })
        }
      }
      sendResponse(ws, requestId, true)
      break
    }

    case 'tools:select': {
      // Mirror of modes:select, for the tools of the chat (the subset of MCP
      // servers): it lives in the renderer, so the choice made on the phone is
      // applied there and comes back to every companion through the broadcast.
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('companion:tools-select', {
            sessionId: req.sessionId ?? null,
            servers: req.servers ?? null,
          })
        }
      }
      sendResponse(ws, requestId, true)
      break
    }

    case 'reasoning:select': {
      // Same route as models:select: the thinking per model lives in the renderer
      // (localStorage), so the toggle made on the phone is applied there — and from
      // there it goes back to every companion through the 'reasoning:change' broadcast.
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('companion:reasoning-select', {
            providerId: req.providerId,
            modelId: req.modelId,
            pref: req.pref,
          })
        }
      }
      sendResponse(ws, requestId, true)
      break
    }

    case 'session:prefs-select': {
      // Thinking/autonomy of ONE chat chosen on the phone: the renderer is the
      // source of truth, so the choice is applied there — and from there it goes back to
      // every companion through 'session:prefs-change'.
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('companion:session-prefs-select', {
            sessionId: req.sessionId ?? null,
            reasoning: req.reasoning,
            permission: req.permission,
          })
        }
      }
      sendResponse(ws, requestId, true)
      break
    }

    case 'prefs:get': {
      // Mirror of worker-config: the preferences live in the renderer, which
      // pushes the snapshot here on every change.
      sendResponse(ws, requestId, true, deps.appPreferences())
      break
    }

    case 'prefs:set': {
      // Change made on the phone: it applies in the renderer (source of truth) and from
      // there the snapshot comes back to every companion.
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('companion:preferences-set', req.prefs)
        }
      }
      sendResponse(ws, requestId, true)
      break
    }

    case 'worker-config:set': {
      // Same route as modes:select: the config lives in the renderer, so the
      // choice made on the phone is applied there and comes back through the broadcast.
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('companion:worker-config-set', req.config)
        }
      }
      sendResponse(ws, requestId, true)
      break
    }

    case 'catalog:get': {
      const catalog = await getCatalog()
      sendResponse(ws, requestId, true, catalog)
      break
    }

    case 'providers:snapshot': {
      const [catalog, credentialProviders, custom, selected] = await Promise.all([
        getCatalog(),
        listCredentialProviders(),
        listCustomProviders(),
        readJson<{ providerId: string; modelId: string }>(StorageKeys.selectedModel),
      ])
      const merged: Record<string, unknown> = { ...catalog }
      for (const provider of custom) merged[provider.id] = provider
      const withModels = custom.filter((p) => Object.keys(p.models).length > 0).map((p) => p.id)
      sendResponse(ws, requestId, true, {
        catalog: merged,
        connectedProviders: [...new Set([...credentialProviders, ...withModels])],
        ...(selected ? { selectedModel: selected } : {}),
      } satisfies ProvidersSnapshotResponse)
      break
    }

    default:
      return false
  }
  return true
}
