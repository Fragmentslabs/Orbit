/**
 * Short audio cue that says "the microphone is open, you can talk now".
 *
 * Synthesized with WebAudio (two soft rising notes, ~180 ms) instead of playing
 * `notification.wav`: that file is 1.1 s long, which would hang over the very first
 * words of the speech, and going through the main process player adds a start delay.
 * The tone sits in the same family as the product sounds — a clean sine "ping" with a
 * fast attack and a smooth decay, kept quiet so it never competes with the speech.
 */

let cueContext: AudioContext | null = null

/** One soft sine note scheduled on the context clock. */
function note(ctx: AudioContext, frequency: number, start: number, duration: number, peak: number) {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = "sine"
  osc.frequency.value = frequency
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.012)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(start)
  osc.stop(start + duration + 0.02)
}

/** Plays the "listening" cue. Never throws: a missing sound must not break the capture. */
export function playListeningCue(): void {
  try {
    cueContext ??= new AudioContext()
    const ctx = cueContext
    void ctx.resume()
    const t = ctx.currentTime + 0.01
    note(ctx, 660, t, 0.1, 0.12)
    note(ctx, 990, t + 0.075, 0.13, 0.12)
  } catch {
    // no audio output available — the visual feedback still says it
  }
}

/** Plays the "stopped" cue: the same two notes, falling — the mirror of the start cue. */
export function playStoppedCue(): void {
  try {
    cueContext ??= new AudioContext()
    const ctx = cueContext
    void ctx.resume()
    const t = ctx.currentTime + 0.01
    note(ctx, 990, t, 0.1, 0.12)
    note(ctx, 660, t + 0.075, 0.13, 0.12)
  } catch {
    // no audio output available — the visual feedback still says it
  }
}
