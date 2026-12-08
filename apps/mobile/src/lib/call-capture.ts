/**
 * The microphone of the streaming call: 16 kHz mono PCM16 from expo-audio's `AudioStream` (the
 * same capture the desktop-mode dictation uses), cut into 30 ms frames. No file, no codec.
 * If the hardware does not deliver 16 kHz the buffers are resampled here.
 */
import { useCallback, useEffect, useRef } from 'react'
import { requestRecordingPermissionsAsync, useAudioStream, type AudioStreamBuffer } from 'expo-audio'
import { UPLINK_FRAME_MS, UPLINK_SAMPLE_RATE, FrameAccumulator, resampleLinear } from './call-uplink'

export interface CallCapture {
  /** Opens the microphone. Resolves false when permission is refused or the stream is missing. */
  start: () => Promise<boolean>
  stop: () => void
}

export function useCallCapture(onFrame: (samples: Int16Array, rawBytes: Uint8Array) => void): CallCapture {
  const accumulator = useRef(new FrameAccumulator((UPLINK_SAMPLE_RATE * UPLINK_FRAME_MS) / 1000))
  const capturing = useRef(false)
  const frameRef = useRef(onFrame)
  useEffect(() => {
    frameRef.current = onFrame
  }, [onFrame])

  const handleBuffer = useCallback((buffer: AudioStreamBuffer) => {
    if (!capturing.current) return
    const raw = new Uint8Array(buffer.data)
    let samples: Int16Array = new Int16Array(buffer.data.slice(0))
    if (buffer.sampleRate > 0 && buffer.sampleRate !== UPLINK_SAMPLE_RATE) {
      samples = resampleLinear(samples, buffer.sampleRate, UPLINK_SAMPLE_RATE)
    }
    for (const frame of accumulator.current.push(samples)) frameRef.current(frame, raw)
  }, [])

  const { stream } = useAudioStream({
    sampleRate: UPLINK_SAMPLE_RATE,
    channels: 1,
    encoding: 'int16',
    onBuffer: handleBuffer,
  })

  const stop = useCallback(() => {
    capturing.current = false
    accumulator.current.reset()
    try {
      stream?.stop()
    } catch {
      /* already stopped */
    }
  }, [stream])

  useEffect(() => stop, [stop])

  const start = useCallback(async () => {
    if (!stream) return false
    const permission = await requestRecordingPermissionsAsync()
    if (!permission.granted) return false
    accumulator.current.reset()
    capturing.current = true
    try {
      await stream.start()
    } catch {
      capturing.current = false
      return false
    }
    return true
  }, [stream])

  return { start, stop }
}
