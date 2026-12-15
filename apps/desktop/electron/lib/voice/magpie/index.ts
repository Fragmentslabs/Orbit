export { MAGPIE_FILES, MAGPIE_ENGINE, MAGPIE_SAMPLE_RATE, magpieLanguage } from "./constants"
export { magpiePrepared, magpiePreparePhase, onMagpiePhaseChange, prepareMagpie } from "./prepare"
export { magpieRunning, magpieSupportsLanguage, shutdownMagpie, speakMagpie, warmMagpie, magpieLog } from "./engine"
export { unsupportedReason as magpieUnsupportedReason } from "./runtime"
