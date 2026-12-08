import { handleAgentsDomain } from './agents'
import { handleAnalyticsDomain } from './analytics'
import { handleChatRunDomain } from './chat-run'
import { handleFoldersDomain } from './folders'
import { handleFragmentsDomain } from './fragments'
import { handleGitDomain } from './git'
import { handleMemoryDomain } from './memory'
import { handlePipelineDomain } from './pipeline'
import { handleRoutinesDomain } from './routines'
import { handleSessionsDomain } from './sessions'
import { handleSettingsDomain } from './settings'
import type { DomainHandler, RequestContext } from './types'

/** The domains already moved out of companion-server.ts, in the order they are tried. */
const DOMAINS: DomainHandler[] = [
  handleGitDomain,
  handleRoutinesDomain,
  handleMemoryDomain,
  handleAnalyticsDomain,
  handleAgentsDomain,
  handlePipelineDomain,
  handleFoldersDomain,
  handleSettingsDomain,
  handleSessionsDomain,
  handleFragmentsDomain,
  handleChatRunDomain,
]

export async function handleDomainRequest(ctx: RequestContext): Promise<boolean> {
  for (const handle of DOMAINS) {
    if (await handle(ctx)) return true
  }
  return false
}
