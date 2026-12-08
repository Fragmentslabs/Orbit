/**
 * Level of a PCM16 block in 0..1, from its RMS in dB over a -50 dB (room silence) to -5 dB
 * (voice close to the microphone) range. Same scale as the dictation UI's `pcmLevel`, which is
 * the scale `SPEECH_LEVEL` and `SPEECH_CONTINUE_LEVEL` are written for.
 */
export function pcmLevel(pcm: Int16Array): number {
  if (pcm.length === 0) return 0
  let sum = 0
  for (let i = 0; i < pcm.length; i++) {
    const sample = pcm[i] / 32768
    sum += sample * sample
  }
  const rms = Math.sqrt(sum / pcm.length)
  if (rms <= 0) return 0
  const db = 20 * Math.log10(rms)
  return Math.min(1, Math.max(0, (db + 50) / 45))
}
