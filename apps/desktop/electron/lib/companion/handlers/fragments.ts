import type { FragmentPhoneEntry } from '@shared/companion'
import { handleFragmentCall } from '../../fragments/fragment-bridge'
import { listFragments, updateFragmentMeta } from '../../fragments/fragment-store'
import { deleteFragment } from '../../fragments/fragment-delete'
import { grantFragmentCapability } from '../../fragments/fragment-grant'
import { isFragmentUntrusted } from '../../fragments/fragment-provenance'
import { fragmentPhoneEntry } from '../../fragments/fragment-phone'
import { createAssetToken } from '../../companion-token'
import { sendResponse } from '../wire'
import { mediaBaseUrl } from '../media-urls'
import type { DomainHandler } from './types'

/**
 * Fragments on the phone: the gallery, a call into one, its permissions, pin and delete.
 */

export const handleFragmentsDomain: DomainHandler = async ({ client, ws, requestId, req }) => {
  switch (req.type) {
    case 'fragments:list': {
      // Newest first, like the desktop's gallery. Every fragment carries the signed address of the
      // page that hosts it in the web view; the token lives in the path, so the page's own files
      // (style.css, app.js) inherit it.
      const base = mediaBaseUrl(client)
      const all = await listFragments()
      const entries: FragmentPhoneEntry[] = await Promise.all(
        all.map(async (m) =>
          fragmentPhoneEntry(
            m,
            `${base}/api/file/fragment/${encodeURIComponent(m.id)}/${createAssetToken('fragment', m.id)}/`,
            await isFragmentUntrusted(m.id),
          ),
        ),
      )
      sendResponse(ws, requestId, true, entries)
      break
    }

    case 'fragments:call': {
      // The same broker the desktop's tab uses: a call needs a known method, the capability declared by
      // the fragment AND granted by the person on the desktop, and its budget. The phone only asks.
      if (typeof req.fragmentId !== 'string' || typeof req.method !== 'string') {
        sendResponse(ws, requestId, false, undefined, 'Invalid fragment call')
        break
      }
      sendResponse(ws, requestId, true, await handleFragmentCall({ fragmentId: req.fragmentId, method: req.method, params: req.params }))
      break
    }

    case 'fragments:grant': {
      // The person's click, from the phone. The same function as the desktop tab's: an unreviewed import is
      // refused, an unknown capability grants nothing, and turning "notify" off cancels what was scheduled.
      if (typeof req.fragmentId !== 'string' || typeof req.capability !== 'string' || typeof req.on !== 'boolean') {
        sendResponse(ws, requestId, false, undefined, 'Invalid grant request')
        break
      }
      const next = await grantFragmentCapability(req.fragmentId, req.capability, req.on)
      if (!next) {
        sendResponse(ws, requestId, false, undefined, 'This permission could not be changed')
        break
      }
      sendResponse(ws, requestId, true, { grants: next.grants })
      break
    }

    case 'fragments:pin': {
      if (typeof req.fragmentId !== 'string' || typeof req.pinned !== 'boolean') {
        sendResponse(ws, requestId, false, undefined, 'Invalid pin request')
        break
      }
      // Only the list pin: the sidebar and panel pins are the desktop's own.
      const next = await updateFragmentMeta(req.fragmentId, { pinned: { list: req.pinned } })
      if (!next) {
        sendResponse(ws, requestId, false, undefined, 'Fragment not found')
        break
      }
      sendResponse(ws, requestId, true, { pinned: next.pinned.list })
      break
    }

    case 'fragments:remove': {
      if (typeof req.fragmentId !== 'string') {
        sendResponse(ws, requestId, false, undefined, 'Invalid remove request')
        break
      }
      // The same function as the desktop's Delete; the 'removed' event tells every view (and every phone).
      const removed = await deleteFragment(req.fragmentId)
      sendResponse(ws, requestId, removed, undefined, removed ? undefined : 'Fragment not found')
      break
    }

    default:
      return false
  }
  return true
}
