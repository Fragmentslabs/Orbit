import { ipcMain } from 'electron'
import { getAppSettings } from '../app-settings'
import { polishDictation, type PolishResult } from './polish'
import { callPolishModel } from './polish-model'

/**
 * IPC `voice:polish` (invoke) `{ text, language? }` -> `{ text, polished, original }`.
 * Dictation only; the real-time call never goes through here. With the setting off it
 * answers the raw text without touching any model.
 */

export const POLISH_CHANNEL = 'voice:polish'

interface PolishPayload {
  text: string
  language?: string
  model?: { providerId: string; modelId: string }
}

function parsePayload(raw: unknown): PolishPayload | null {
  if (!raw || typeof raw !== 'object') return null
  const { text, language, model } = raw as { text?: unknown; language?: unknown; model?: unknown }
  if (typeof text !== 'string') return null
  const m = model as { providerId?: unknown; modelId?: unknown } | null | undefined
  return {
    text,
    language: typeof language === 'string' ? language : undefined,
    model: typeof m?.providerId === 'string' && typeof m.modelId === 'string' ? { providerId: m.providerId, modelId: m.modelId } : undefined,
  }
}

export function registerPolishIpc(): void {
  ipcMain.handle(POLISH_CHANNEL, async (_event, raw: unknown): Promise<PolishResult> => {
    const payload = parsePayload(raw)
    if (!payload) return { text: '', polished: false, original: '' }
    if (!getAppSettings().dictationPolish) return { text: payload.text, polished: false, original: payload.text }
    return polishDictation(payload.text, { language: payload.language }, callPolishModel(payload.model))
  })
}
