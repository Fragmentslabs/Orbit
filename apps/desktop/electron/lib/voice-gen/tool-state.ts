import type { SpeechModelSpec } from '@shared/voice-gen'

/**
 * What the chat needs to know about the voice section, synchronously: the chat assembles its
 * tools without waiting, so the main process keeps this snapshot fresh (after a download, a
 * removal, a cloned voice or a change of activation) and the tools read it.
 *
 * Pure on purpose (no Electron): the tool catalog and the tool builders import it in tests.
 */
export interface SpeechToolState {
  /** The person turned the Voice section on. */
  activated: boolean
  /** The model `speak` uses; null = none installed. */
  model: SpeechModelSpec | null
  /** Names of the cloned voices the person registered. */
  voices: string[]
}

let state: SpeechToolState = { activated: false, model: null, voices: [] }

export function setSpeechToolState(next: SpeechToolState): void {
  state = next
}

export function getSpeechToolState(): SpeechToolState {
  return state
}

/** Do the chat tools of the voice section exist? Only when it is on AND something can speak. */
export function speechToolsAvailable(): boolean {
  return state.activated && state.model !== null
}
