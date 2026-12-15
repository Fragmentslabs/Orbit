import { describe, expect, it, vi } from 'vitest'
import type { SendMessageInput } from '@shared/chat'

/**
 * Call mode: the answer is going to be read aloud, so the prompt asks for
 * short answers without formatting — and only when the option comes turned on.
 */

vi.mock('electron', () => ({
  app: { getPath: () => '.', getName: () => 'orbit', getVersion: () => '0.0.0', isPackaged: false },
  ipcMain: { handle: () => {}, on: () => {} },
  safeStorage: { isEncryptionAvailable: () => false },
  BrowserWindow: class {},
}))
vi.mock('./memory/service', () => ({ loadPromptContext: async () => null }))
vi.mock('./skills', () => ({ loadSkills: async () => [] }))
vi.mock('./mcp', () => ({ listMcpToolDescriptions: () => [] }))
vi.mock('./past-chats', () => ({ buildPastChatsContext: async () => '', detectPastChatsIntent: () => false }))
// Subchats read the storage (app.getPath), which does not exist outside Electron.
vi.mock('./subchats', () => ({ listSubchats: async () => [], formatSubchatsBlock: () => '', conversationOriginBlock: async () => '' }))
/** Voice as in Preferences; each test turns the halves on/off. */
const voiceFlags = { tts: true, stt: true }
vi.mock('./app-settings', async () => {
  const { DEFAULT_APP_SETTINGS } = await import('@shared/app-settings')
  return {
    agentMayUseBrowser: () => false,
    agentMayControlComputer: () => false,
    getAppSettings: () => ({
      ...DEFAULT_APP_SETTINGS,
      voice: {
        ...DEFAULT_APP_SETTINGS.voice,
        tts: { ...DEFAULT_APP_SETTINGS.voice.tts, enabled: voiceFlags.tts },
        stt: { ...DEFAULT_APP_SETTINGS.voice.stt, enabled: voiceFlags.stt },
      },
    }),
  }
})

const { buildSystemPrompt } = await import('./prompts')

function turn(voiceCall: boolean): SendMessageInput {
  return {
    sessionId: 's1',
    text: 'what time does the market open?',
    providerId: 'p',
    modelId: 'm',
    mode: 'chat',
    options: { voiceCall },
  } as SendMessageInput
}

describe('call mode in the system prompt', () => {
  it('asks for a spoken, short answer without Markdown', async () => {
    const prompt = await buildSystemPrompt(turn(true))
    expect(prompt).toContain('VOICE CALL ACTIVE')
    expect(prompt).toMatch(/NEVER use Markdown/)
    // Before tools, a short sentence so the call does not go mute.
    expect(prompt).toMatch(/before any tool call/i)
  })

  it('covers transcription errors, numbers, examples and stays small', async () => {
    const prompt = await buildSystemPrompt(turn(true))
    expect(prompt).toMatch(/Speech recognition errors/)
    expect(prompt).toMatch(/digits and symbols/)
    expect(prompt).toMatch(/Examples:/)
    expect(prompt).toContain('Good:')
    const block = prompt.slice(prompt.indexOf('VOICE CALL ACTIVE'))
    const end = block.indexOf('Good: "Staging or production?"')
    expect(end).toBeGreaterThan(0)
    expect(block.slice(0, end).split(/\s+/).length).toBeLessThan(560)
  })

  it('adds the vocabulary line only in the call', async () => {
    const withDir = { ...turn(true), directory: 'C:\Projects\Orbit' } as SendMessageInput
    expect(await buildSystemPrompt(withDir)).toContain('likely to be misheard')
    expect(await buildSystemPrompt({ ...withDir, options: { voiceCall: false } } as SendMessageInput)).not.toContain('likely to be misheard')
  })

  it('outside the call it does not show up', async () => {
    expect(await buildSystemPrompt(turn(false))).not.toContain('VOICE CALL ACTIVE')
  })
})

describe('voice delivery in the prompt', () => {
  const withText = (text: string, options: Record<string, unknown> = { voiceCall: true }) =>
    buildSystemPrompt({ ...turn(false), text, options } as SendMessageInput)

  it('a story / "lê tudo" drops the short-answer cap and says the whole reply will be read', async () => {
    const prompt = await withText('me conta uma história')
    expect(prompt).toContain('VOICE CALL ACTIVE')
    expect(prompt).toMatch(/EVERYTHING you write is read aloud/)
    expect(prompt).not.toMatch(/usually in one to three short sentences/)
    expect(prompt).not.toMatch(/The voice reads only each paragraph's opening/)
  })

  it('the default request keeps the digest instructions', async () => {
    const prompt = await withText('what time does the market open?')
    expect(prompt).toMatch(/The voice reads only each paragraph's opening/)
    expect(prompt).toMatch(/one to three short sentences/)
  })

  it('"só na tela" silences the voice for this reply inside a call', async () => {
    const prompt = await withText('what time does the market open? só na tela')
    expect(prompt).toContain('VOICE CALL ACTIVE')
    expect(prompt).toMatch(/nothing will be read aloud/)
    expect(prompt).not.toMatch(/NEVER use Markdown/)
  })

  it('the overlay drops the voice-only wording without a call, and follows the mode inside one', async () => {
    const silent = await withText('what does this say?', { overlay: true })
    expect(silent).toContain('OVERLAY')
    expect(silent).not.toContain('and spoken exactly as you write it')
    expect(silent).not.toMatch(/its first sentence is the one spoken/)
    const told = await withText('me conta uma história', { overlay: true, voiceCall: true })
    expect(told).toMatch(/no short-answer cap/)
    expect(told).toMatch(/EVERYTHING you write is read aloud/)
  })
})

describe('audio off in Preferences', () => {
  it('with both halves on, nothing to explain', async () => {
    voiceFlags.tts = true
    voiceFlags.stt = true
    const prompt = await buildSystemPrompt(turn(false))
    expect(prompt).not.toContain('Creating audio files')
    expect(prompt).not.toContain('Transcribing audio')
  })

  it('each half off becomes an instruction on how to answer', async () => {
    voiceFlags.tts = false
    voiceFlags.stt = false
    const prompt = await buildSystemPrompt(turn(false))
    expect(prompt).toContain('Creating audio files (text-to-speech) is DISABLED')
    expect(prompt).toContain('Transcribing audio (speech-to-text) is DISABLED')
    expect(prompt).toContain('Settings → Voice')
    voiceFlags.tts = true
    voiceFlags.stt = true
  })

  it('in the quick modes, pictures come only on request and with one search', async () => {
    const withResearch = (options: { voiceCall?: boolean; overlay?: boolean }) =>
      buildSystemPrompt({ ...turn(false), options: { research: true, ...options } } as SendMessageInput)
    for (const options of [{ voiceCall: true }, { overlay: true }] as const) {
      const prompt = await withResearch(options)
      expect(prompt).toContain('PICTURES FROM THE WEB (quick mode)')
      expect(prompt).not.toContain('even if the user did not ask')
    }
    const chat = await withResearch({})
    expect(chat).toContain('even if the user did not ask')
    expect(chat).not.toContain('(quick mode)')
    // Chat: pictures go with the section they illustrate, lists get an entity per item.
    expect(chat).toContain('never in one gallery')
    expect(chat).toContain('entity line per item')
  })

  it('the shortcut panel announces a slow tool in one sentence, but looks at the screen without preamble', async () => {
    const prompt = await buildSystemPrompt({ ...turn(false), options: { overlay: true } } as SendMessageInput)
    expect(prompt).toContain('Before any SLOW tool')
    expect(prompt).toContain('NO sentence before it')
    expect(prompt).toMatch(/screen tools .* are the exception/)
  })
})
