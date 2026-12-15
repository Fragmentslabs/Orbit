import { app } from 'electron'
import { getAppSettings } from '../../app-settings'
import { isDeniedApp, isDeniedQuery } from '../../computer/safety'
import { tNow } from '../../i18n'
import { MacAppCatalog, MacSystemActions } from './adapters/macos'
import type { ResultLine } from './application/route-utterance'
import { ROUTER_DOWNLOAD_BYTES, ROUTER_MANIFEST, downloadRouterModel, routerModelDir, routerModelInstalled } from './model/router-model'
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
    case 'ambiguous':
      return tNow('overlayRouter.ambiguous', { options: line.options.join(', ') })
    case 'failed':
      return line.what === 'open' ? tNow('overlayRouter.failedOpen', { app: line.app ?? '' }) : tNow('overlayRouter.failedVolume')
  }
}

let service: OverlayRouterService | null = null

/** The router of the running app. Built on first use; holds nothing while the setting is off. */
export function overlayRouter(): OverlayRouterService {
  if (!service) {
    service = new OverlayRouterService({
      settings: () => getAppSettings().overlay,
      modelDir: () => (routerModelInstalled(app.getPath('userData')) ? routerModelDir(app.getPath('userData')) : null),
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

/** What Preferences shows about the model: on disk, downloadable at all, and how big the download is. */
export function routerModelStatus(): { installed: boolean; hosted: boolean; bytes: number } {
  return { installed: routerModelInstalled(app.getPath('userData')), hosted: ROUTER_MANIFEST.hosted, bytes: ROUTER_DOWNLOAD_BYTES }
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
