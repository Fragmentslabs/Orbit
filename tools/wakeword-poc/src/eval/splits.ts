/**
 * Voice split used by the openWakeWord head (the only candidate that is trained here).
 * Training voices never appear in the openWakeWord evaluation; sherpa-onnx is not trained
 * and is evaluated on every voice, and also on the held-out subset for a like-for-like comparison.
 */
export const TRAIN_VOICES = new Set(["say:Samantha", "say:Tara", "say:Aman", "say:Fred", "say:Joana", "supertonic:F1", "supertonic:F2", "supertonic:F3", "supertonic:M1", "supertonic:M2", "supertonic:M3"])
export const voiceKey = (m: { engine: string; voice: string }) => `${m.engine}:${m.voice}`
export const isTrainVoice = (m: { engine: string; voice: string }) => TRAIN_VOICES.has(voiceKey(m))
