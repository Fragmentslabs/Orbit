import { captureWorkletUrl, CALL_CAPTURE_PROCESSOR } from "./capture-worklet"
import { noiseSuppressors } from "./noise/providers"
import type { NoiseSuppressorInstance } from "./noise/port"
import { PcmFramer, frameLevel } from "./frames"
import { PlaybackScheduler } from "./playback-scheduler"
import type { AudioOutMessage, FlushMessage, PlaybackAck } from "@/electron/lib/voice-call/protocol"

export interface AudioSessionHandlers {
  onFrame(frame: Int16Array): void
  onLevel(level: number): void
  sendAck(ack: PlaybackAck): void
  /** Playback position (ms of agent audio that already sounded) on every ack. */
  onProgress?(playedMs: number): void
}

/** Frames merged into one meter value (3 x 20 ms is close to the classic 64 ms bar). */
const FRAMES_PER_LEVEL = 3
const TICK_MS = 50

/**
 * Everything audible or audible-to: the microphone (with Chromium's echo cancellation, which is
 * what lets the person talk over the agent on speakers) and the gapless playback of the agent.
 * Browser-only; the maths live in `frames.ts` and `playback-scheduler.ts`.
 */
export class AudioSession {
  private capture: AudioContext | null = null
  private playback: AudioContext | null = null
  private stream: MediaStream | null = null
  private node: AudioWorkletNode | null = null
  private suppressor: NoiseSuppressorInstance | null = null
  private scheduler: PlaybackScheduler | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private epoch = 0
  private levelPeak = 0
  private levelCount = 0
  private muted = false

  constructor(private readonly handlers: AudioSessionHandlers) {}

  /** Opens the speakers and the microphone. Call it from the user's gesture. */
  async open(micDeviceId: string | null, suppressorId: string | null = null): Promise<void> {
    const provider = noiseSuppressors.get(suppressorId)
    this.playback = new AudioContext()
    // The suppressor's model fixes the capture rate; without one the device's own rate stays.
    this.capture = new AudioContext(provider ? { sampleRate: provider.sampleRate } : undefined)
    await Promise.all([this.playback.resume(), this.capture.resume()])
    this.scheduler = new PlaybackScheduler(this.playback)
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(micDeviceId ? { deviceId: { ideal: micDeviceId } } : {}),
      },
    })
    this.setMuted(this.muted)
    const url = captureWorkletUrl()
    try {
      await this.capture.audioWorklet.addModule(url)
    } finally {
      URL.revokeObjectURL(url)
    }
    const framer = new PcmFramer(this.capture.sampleRate)
    const node = new AudioWorkletNode(this.capture, CALL_CAPTURE_PROCESSOR)
    node.port.onmessage = (event: MessageEvent<Float32Array>) => {
      for (const frame of framer.push(event.data)) this.deliver(frame)
    }
    const mute = this.capture.createGain()
    mute.gain.value = 0 // keeps the graph pulled without sending the microphone to the speakers
    const source = this.capture.createMediaStreamSource(this.stream)
    // The suppressor is optional by nature: if its model cannot load, the call goes on without it.
    try {
      this.suppressor = (await provider?.create(this.capture)) ?? null
    } catch (err) {
      console.warn(`[call] noise suppressor "${provider?.id}" unavailable:`, err)
    }
    if (this.suppressor) {
      source.connect(this.suppressor.node)
      this.suppressor.node.connect(node)
    } else {
      source.connect(node)
    }
    node.connect(mute)
    mute.connect(this.capture.destination)
    this.node = node
    this.timer = setInterval(() => this.tick(), TICK_MS)
  }

  /**
   * Mutes the microphone: the track keeps running but delivers silence, so the connection and the
   * turn detection stay alive and nothing the person says reaches the agent.
   */
  setMuted(muted: boolean): void {
    this.muted = muted
    this.stream?.getAudioTracks().forEach((track) => {
      track.enabled = !muted
    })
  }

  /** Agent audio from main. Chunks of an older epoch (a cut answer) are dropped. */
  enqueue(message: AudioOutMessage): void {
    if (message.epoch < this.epoch || !this.scheduler) return
    this.epoch = message.epoch
    this.scheduler.enqueue(message.pcm, message.sampleRate)
    this.tick()
  }

  flush(message: FlushMessage): void {
    this.epoch = message.epoch
    this.scheduler?.flush()
    this.handlers.onProgress?.(0)
  }

  close(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.scheduler?.flush()
    if (this.node) this.node.port.onmessage = null
    this.suppressor?.dispose()
    this.suppressor = null
    this.stream?.getTracks().forEach((track) => track.stop())
    void this.capture?.close().catch(() => {})
    void this.playback?.close().catch(() => {})
    this.capture = this.playback = this.stream = this.node = this.scheduler = null
  }

  private deliver(frame: Int16Array): void {
    this.handlers.onFrame(frame)
    this.levelPeak = Math.max(this.levelPeak, frameLevel(frame))
    if (++this.levelCount >= FRAMES_PER_LEVEL) {
      this.handlers.onLevel(this.levelPeak)
      this.levelPeak = 0
      this.levelCount = 0
    }
  }

  private tick(): void {
    const ack = this.scheduler?.tick()
    if (ack) {
      this.handlers.sendAck({ epoch: this.epoch, ...ack })
      this.handlers.onProgress?.(ack.playedMs)
    }
  }
}
