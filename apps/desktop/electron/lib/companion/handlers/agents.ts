import type { CompanionAgent, SaveAgentResult } from '@shared/companion'
import type { ProfileId } from '@shared/chat'
import { BUILTIN_PROFILES, isUserProfileId, agentIdOf, userProfileId, emptyAgentInput, type AgentDefinition, type AgentInput } from '@shared/agents'
import { getAgentSync, listAgentsSync, loadAgents, removeAgent, saveAgent } from '../../agents/store'
import { sendResponse } from '../wire'
import type { DomainHandler } from './types'

/**
 * Agents of the companion API: list, save and remove.
 */

export function toCompanionAgent(a: AgentDefinition): CompanionAgent {
  return {
    id: userProfileId(a.id),
    name: a.name,
    icon: a.icon,
    whenToUse: a.whenToUse,
    prompt: a.prompt,
    features: a.features,
    pinnedSkills: a.pinnedSkills.length,
  }
}

/** The editable part of a saved agent: everything but what the installation adds. */
function agentInputOf(a: AgentDefinition): AgentInput {
  const { version: _version, id: _id, origin: _origin, createdAt: _createdAt, updatedAt: _updatedAt, ...input } = a
  return input
}

/**
 * The agent a phone asked for when it created a chat: a built-in craft or an agent that still
 * exists. Anything else (a deleted agent, a made-up id) is dropped, so the chat is a general one
 * and never carries a profile the engine cannot resolve.
 */
export async function validCreateProfile(raw: unknown): Promise<ProfileId | undefined> {
  if (typeof raw !== 'string') return undefined
  if ((BUILTIN_PROFILES as readonly string[]).includes(raw)) return raw as ProfileId
  if (!isUserProfileId(raw)) return undefined
  await loadAgents()
  return getAgentSync(agentIdOf(raw)) ? raw : undefined
}

export const handleAgentsDomain: DomainHandler = async ({ ws, requestId, req }) => {
  switch (req.type) {
    case 'agents:list': {
      await loadAgents()
      sendResponse(ws, requestId, true, listAgentsSync().map(toCompanionAgent))
      break
    }

    case 'agents:save': {
      await loadAgents()
      const existing = typeof req.id === 'string' && isUserProfileId(req.id) ? getAgentSync(agentIdOf(req.id)) : null
      if (req.id && !existing) {
        sendResponse(ws, requestId, true, { ok: false, reason: 'missing' } satisfies SaveAgentResult)
        break
      }
      // The patch is merged over what is saved, so what the phone does not show (pinned skills,
      // allowed tools, sections, craft, model) survives. The store validates and clamps the result.
      const base: AgentInput = existing ? agentInputOf(existing) : emptyAgentInput()
      const patch = req.patch ?? {}
      const merged: AgentInput = {
        ...base,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
        ...(patch.prompt !== undefined ? { prompt: patch.prompt } : {}),
        ...(patch.whenToUse !== undefined ? { whenToUse: patch.whenToUse } : {}),
        features: { ...base.features, ...(patch.features ?? {}) },
      }
      const saved = await saveAgent(merged, existing?.id)
      const result: SaveAgentResult = saved.ok ? { ok: true, agent: toCompanionAgent(saved.agent) } : { ok: false, reason: saved.reason }
      sendResponse(ws, requestId, true, result)
      break
    }

    case 'agents:remove': {
      const removed = isUserProfileId(req.id) ? await removeAgent(agentIdOf(req.id)) : false
      sendResponse(ws, requestId, true, removed)
      break
    }

    default:
      return false
  }
  return true
}
