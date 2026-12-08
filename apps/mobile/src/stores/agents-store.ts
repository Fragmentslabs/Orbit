import { create } from 'zustand'
import type { AgentSavePatch, CompanionAgent, SaveAgentResult } from '@orbit/shared'
import { useConnectionStore } from './connection-store'

/**
 * The agents a new chat can run with: a mirror of the desktop's list (the desktop owns them).
 *
 * An agent is the base identity of a chat and is fixed when the chat is created, so the phone
 * only picks it for a NEW chat (`pending`) and then shows it as a badge. A desktop that does not
 * know `agents:list` answers "unknown request": `supported` stays false and the selector is not
 * drawn, instead of showing a choice that cannot be honored.
 */
interface AgentsState {
  agents: CompanionAgent[]
  /** True once the host answered the list. */
  supported: boolean
  /** The agent picked for the next new chat; null = the general setup. */
  pending: string | null

  load: () => Promise<void>
  setPending: (profile: string | null) => void
  /** Creates (no id) or edits an agent; null when the desktop could not be reached. */
  save: (id: string | undefined, patch: AgentSavePatch) => Promise<SaveAgentResult | null>
  remove: (id: string) => Promise<boolean>
  /** Returns the pick for the chat being created and clears it. */
  takePending: () => string | null
}

export const useAgentsStore = create<AgentsState>((set, get) => ({
  agents: [],
  supported: false,
  pending: null,

  load: async () => {
    const { wsClient, connection } = useConnectionStore.getState()
    if (connection.status !== 'connected') return
    try {
      const res = await wsClient.send({ type: 'agents:list' })
      if (res.ok && Array.isArray(res.data)) {
        const agents = res.data as CompanionAgent[]
        const pending = get().pending
        // A pick whose agent was deleted since falls back to the general chat.
        set({ agents, supported: true, pending: pending && !agents.some((a) => a.id === pending) && pending.startsWith('agent:') ? null : pending })
      } else {
        set({ supported: false, agents: [] })
      }
    } catch {
      // WS unavailable — keeps what it had
    }
  },

  setPending: (profile) => set({ pending: profile }),

  save: async (id, patch) => {
    const { wsClient, connection } = useConnectionStore.getState()
    if (connection.status !== 'connected') return null
    try {
      const res = await wsClient.send({ type: 'agents:save', ...(id ? { id } : {}), patch })
      if (!res.ok || !res.data) return null
      const result = res.data as SaveAgentResult
      if (result.ok) await get().load()
      return result
    } catch {
      return null
    }
  },

  remove: async (id) => {
    const { wsClient, connection } = useConnectionStore.getState()
    if (connection.status !== 'connected') return false
    try {
      const res = await wsClient.send({ type: 'agents:remove', id })
      if (res.ok && res.data === true) {
        // A pick of the agent just deleted falls back to the general chat.
        if (get().pending === id) set({ pending: null })
        await get().load()
        return true
      }
    } catch {
      // WS unavailable
    }
    return false
  },

  takePending: () => {
    const { pending, supported } = get()
    if (pending) set({ pending: null })
    return supported ? pending : null
  },
}))
