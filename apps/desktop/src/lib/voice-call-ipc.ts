import {
  CALL_CHANNELS,
  type AudioOutMessage,
  type CallEventMessage,
  type CallStartRequest,
  type CallTurnConfig,
  type CallStartResult,
  type FlushMessage,
  type NeedsAttentionMessage,
  type PlaybackAck,
} from "@/electron/lib/voice-call/protocol"

type Listener<T> = (payload: T) => void

function subscribe<T>(channel: string, listener: Listener<T>): () => void {
  const wrapper = window.ipcRenderer.on(channel, (payload) => listener(payload as T))
  return () => window.ipcRenderer.off(channel, wrapper)
}

/**
 * The renderer's bridge to the realtime call in main (`voicecall:*`, see
 * electron/lib/voice-call/protocol.ts). The microphone stream uses `send` (binary, no reply).
 */
export const voiceCallApi = {
  start: (request: CallStartRequest) =>
    window.ipcRenderer.invoke(CALL_CHANNELS.start, request) as Promise<CallStartResult>,
  /** The modes changed during the call: the next utterance carries them. */
  updateTurn: (turn: CallTurnConfig) => window.ipcRenderer.send(CALL_CHANNELS.turn, turn),
  hangUp: () => window.ipcRenderer.invoke(CALL_CHANNELS.hangup) as Promise<unknown>,
  interrupt: () => window.ipcRenderer.send(CALL_CHANNELS.interrupt),
  /** Reads aloud text already on screen (the rest of a cut answer); ignored when no call is running. */
  speak: (text: string) => window.ipcRenderer.send(CALL_CHANNELS.speak, text),
  sendAudio: (frame: ArrayBuffer) => window.ipcRenderer.send(CALL_CHANNELS.audio, frame),
  sendPlayback: (ack: PlaybackAck) => window.ipcRenderer.send(CALL_CHANNELS.playback, ack),
  onAudioOut: (l: Listener<AudioOutMessage>) => subscribe(CALL_CHANNELS.audioOut, l),
  onFlush: (l: Listener<FlushMessage>) => subscribe(CALL_CHANNELS.flush, l),
  onEvent: (l: Listener<CallEventMessage>) => subscribe(CALL_CHANNELS.event, l),
  onNeedsAttention: (l: Listener<NeedsAttentionMessage>) => subscribe(CALL_CHANNELS.needsAttention, l),
}
