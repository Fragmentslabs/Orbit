import type { PcmChunk } from '../domain/audio'
import type { Unsubscribe } from './stt'

/** Where the person's voice comes from: a microphone, a phone over the network, a recorded file. */
export interface AudioSource {
  /** Sample rate of the chunks it delivers. */
  readonly sampleRate: number
  start(onChunk: (chunk: PcmChunk) => void): Promise<void>
  stop(): Promise<void>
}

/** Where the agent's voice goes. Playback may happen far from here (a renderer, a phone). */
export interface AudioSink {
  /** Queues audio to be played after what is already queued. */
  play(chunk: PcmChunk): void
  /** Stops playback at once and discards everything queued. */
  flush(): void
  /**
   * How much audio the person has actually heard since the last `flush` or since the sink was
   * created, in milliseconds. Used to cut an interrupted answer at the right word. Sinks that
   * cannot know return the amount queued so far.
   */
  playedMs(): number
  /** Resolves when everything queued has finished playing (or after `flush`). */
  whenDrained(): Promise<void>
  /** Called when playback of queued audio actually starts, for latency metrics. */
  onPlaybackStarted(listener: () => void): Unsubscribe
}
