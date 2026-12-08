import { handleGitDomain } from './git'
import type { DomainHandler, RequestContext } from './types'

/** The domains already moved out of companion-server.ts, in the order they are tried. */
const DOMAINS: DomainHandler[] = [handleGitDomain]

export async function handleDomainRequest(ctx: RequestContext): Promise<boolean> {
  for (const handle of DOMAINS) {
    if (await handle(ctx)) return true
  }
  return false
}
