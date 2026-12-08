/** Agents on the phone: list, save and remove. */

import type { AgentFeature, AgentIcon } from '../agents'

/**
 * The agents a new chat can run with, besides the general setup and the built-in crafts (the
 * phone knows those). An older host answers "unknown request": the phone then hides the selector.
 */
export interface ListAgentsRequest {
  type: 'agents:list'
}

/** One agent of the person, as the phone lists and edits it. `id` is the profile id (`agent:<id>`). */
export interface CompanionAgent {
  id: string
  name: string
  icon: AgentIcon
  /** One line saying when this agent is the right one. Empty when the person wrote none. */
  whenToUse: string
  /** The whole system prompt of the chat. Empty = nothing is injected. */
  prompt: string
  /** The Orbit features the agent lets on. */
  features: Record<AgentFeature, boolean>
  /** How many skills are pinned on it (the phone shows the count; the desktop picks them). */
  pinnedSkills: number
}

/**
 * What the phone edits of an agent. What it does not show (pinned skills, allowed tools, prompt
 * sections, craft, model) stays as it is on the desktop: the host merges this over the saved agent
 * and validates the result like any save from the desktop.
 */
export interface AgentSavePatch {
  name?: string
  icon?: AgentIcon
  prompt?: string
  whenToUse?: string
  features?: Partial<Record<AgentFeature, boolean>>
}

/** Creates an agent (no `id`) or edits one. */
export interface SaveAgentRequest {
  type: 'agents:save'
  /** The profile id (`agent:<id>`) of the agent to edit. */
  id?: string
  patch: AgentSavePatch
}

export interface RemoveAgentRequest {
  type: 'agents:remove'
  id: string
}

/** The answer of `agents:save`. `name`: empty name; `limit`: too many agents; `missing`: it was deleted meanwhile. */
export type SaveAgentResult = { ok: true; agent: CompanionAgent } | { ok: false; reason: 'name' | 'limit' | 'missing' }
