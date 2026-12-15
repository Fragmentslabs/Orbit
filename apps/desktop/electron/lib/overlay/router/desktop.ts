import { app } from 'electron'
import { getAppSettings } from '../../app-settings'
import { isDeniedApp, isDeniedQuery } from '../../computer/safety'
import { tNow } from '../../i18n'
import { MacAppCatalog, MacSystemActions } from './adapters/macos'
import type { ResultLine } from './application/route-utterance'
import { ROUTER_DOWNLOAD_BYTES, ROUTER_MANIFEST, downloadRouterModel, resolveRouterModel, type RouterModelSource } from './model/router-model'
import { OverlayRouterService } from './service'

/** One line for the panel, in the app's language. */
export function formatResultLine(line: ResultLine): string {
  switch (line.kind) {
    case 'opened':
      return tNow('overlayRouter.opened', { app: line.app })
    case 'volume':
      return tNow('overlayRouter.volume', { level: line.level })
    case 'muted':
      return tNow('overlayRouter.muted')
    case 'url':
      return tNow('overlayRouter.url', { host: line.host })
    case 'media':
      return tNow(`overlayRouter.media.${line.action}`, { player: line.player })
    case 'ambiguous':
      return tNow('overlayRouter.ambiguous', { options: line.options.join(', ') })
    case 'failed':
      if (line.what === 'open') return tNow('overlayRouter.failedOpen', { app: line.app ?? '' })
      if (line.what === 'url') return tNow('overlayRouter.failedUrl', { host: line.host ?? '' })
      return line.what === 'media' ? tNow('overlayRouter.failedMedia') : tNow('overlayRouter.failedVolume')
  }
}

let service: OverlayRouterService | null = null

/** The router of the running app. Built on first use; holds nothing while the setting is off. */
export function overlayRouter(): OverlayRouterService {
  if (!service) {
    service = new OverlayRouterService({
      settings: () => getAppSettings().overlay,
      modelDir: () => {
        const found = currentRouterModel()
        return found.source === 'missing' ? null : found.dir
      },
      model: ROUTER_MANIFEST,
      // macOS first. Windows and Linux plug in here: an AppCatalog (Start menu / desktop entries) and
      // SystemActions (Core Audio / pactl); until then the router never handles anything there.
      platform: process.platform === 'darwin' ? { catalog: new MacAppCatalog(), actions: new MacSystemActions() } : null,
      isDenied: (target) => ('query' in target ? isDeniedQuery(target.query) : isDeniedApp(target)),
      format: formatResultLine,
      log: (message) => console.warn(message),
      rss: () => process.memoryUsage().rss,
    })
  }
  return service
}

function currentRouterModel() {
  return resolveRouterModel({ userDataDir: app.getPath('userData'), resourcesPath: app.isPackaged ? process.resourcesPath : null })
}

export interface RouterModelStatus {
  /** Where the model in use comes from; `missing` when none is found. */
  source: RouterModelSource
  /** The folder in use (or where a download would go when missing). */
  dir: string
  /** Size on disk, 0 when missing. */
  bytes: number
  /** A download source is configured in this build. */
  hosted: boolean
  /** Size of the download, for the consent text. */
  downloadBytes: number
}

/** What Preferences shows about the model: where it is, how big, and whether it can be downloaded. */
export function routerModelStatus(): RouterModelStatus {
  const found = currentRouterModel()
  return { source: found.source, dir: found.dir, bytes: found.bytes, hosted: ROUTER_MANIFEST.hosted, downloadBytes: ROUTER_DOWNLOAD_BYTES }
}

/** Runs only on the person's click in Preferences (the consent text names the size). */
export async function downloadRouterModelForUser(): Promise<{ ok: boolean; error?: string }> {
  try {
    await downloadRouterModel(app.getPath('userData'))
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
