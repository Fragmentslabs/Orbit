import { describe, expect, it, vi } from 'vitest'
import type { SendMessageInput } from '@shared/chat'

vi.mock('electron', () => ({ app: { getPath: () => '.' }, ipcMain: { handle: () => {}, on: () => {} } }))
vi.mock('./ask-broker', () => ({ rejectSession: () => {} }))
vi.mock('./chat-engine', () => ({ abortChat: () => {}, runChat: () => {}, startSessionNaming: async () => {} }))
vi.mock('./loop-engine', () => ({ abortLoop: () => {}, runChatWithLoop: () => {} }))
vi.mock('./orchestrator', () => ({ abortOrchestration: () => {}, runOrchestration: () => {} }))
vi.mock('./permission', () => ({ clearSessionTrust: () => {} }))
vi.mock('./profiles', () => ({ profileOf: async () => null, restrictInput: (i: unknown) => i }))
vi.mock('./storage', () => ({ readJson: async () => null }))

const { withVoiceCallReasoningOff } = await import('./send-dispatch')

const base = (options: SendMessageInput['options']): SendMessageInput =>
  ({ sessionId: 's', text: 'hi', providerId: 'p', modelId: 'm', mode: 'chat', options }) as SendMessageInput

describe('withVoiceCallReasoningOff', () => {
  it('turns reasoning off for a call without mutating the original', () => {
    const input = base({ voiceCall: true, reasoning: { enabled: true, variantId: 'high' } })
    const out = withVoiceCallReasoningOff(input)
    expect(out.options.reasoning).toEqual({ enabled: false })
    expect(input.options.reasoning).toEqual({ enabled: true, variantId: 'high' })
  })

  it('leaves normal turns alone', () => {
    const input = base({ reasoning: { enabled: true } })
    expect(withVoiceCallReasoningOff(input)).toBe(input)
  })
})
