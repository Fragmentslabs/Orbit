import type { AppCatalog, SystemActions } from '../ports/system-actions'
import { LinuxAppCatalog, LinuxSystemActions } from './linux'
import { MacAppCatalog, MacSystemActions } from './macos'
import { WindowsAppCatalog, WindowsSystemActions } from './windows'

/** The adapters for the running platform, or null where the router has none (it then never handles anything). */
export function createPlatformAdapters(platform: NodeJS.Platform): { catalog: AppCatalog; actions: SystemActions } | null {
  switch (platform) {
    case 'darwin':
      return { catalog: new MacAppCatalog(), actions: new MacSystemActions() }
    case 'win32':
      return { catalog: new WindowsAppCatalog(), actions: new WindowsSystemActions() }
    case 'linux':
      return { catalog: new LinuxAppCatalog(), actions: new LinuxSystemActions() }
    default:
      return null
  }
}
