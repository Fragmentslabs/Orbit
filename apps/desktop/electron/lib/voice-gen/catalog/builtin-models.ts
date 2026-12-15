import type { SpeechModelSpec } from '@shared/voice-gen'
import { hfResolveUrl } from '../../model-pinning'

/**
 * The speech models that ship in the catalog, as DATA. Nothing here runs a model: `engine` says
 * which adapter does, `family` is the runtime's name for the architecture, and `speech` says what
 * the model can do, which is what the screen and the chat tools offer.
 *
 * Every file is pinned to a commit with its exact size and sha256 (`model-pinning.ts`; the
 * catalog test enforces it). Nothing is downloaded until the person asks for it.
 */

const AUDIO8_CONTROLS = {
  temperature: { min: 0.1, max: 1.5, default: 0.8 },
  topP: { min: 0.1, max: 1, default: 0.8 },
  topK: { min: 1, max: 200, default: 30 },
  maxNewTokens: { min: 64, max: 2048, default: 1024 },
}

/** The non-verbal tags OmniVoice documents (audio.cpp docs/models/omnivoice.md, "Tags"). */
export const OMNIVOICE_TAGS = [
  '[laughter]',
  '[sigh]',
  '[confirmation-en]',
  '[question-en]',
  '[question-ah]',
  '[question-oh]',
  '[question-ei]',
  '[question-yi]',
  '[surprise-ah]',
  '[surprise-oh]',
  '[surprise-wa]',
  '[surprise-yo]',
  '[dissatisfaction-hnn]',
]

export const BUILTIN_SPEECH_MODELS: SpeechModelSpec[] = [
  {
    id: 'audio8-realistic-air-q8',
    kind: 'tts',
    engine: 'audiocpp',
    family: 'audio8_tts',
    name: 'Audio8 Realistic Air 0.6B',
    description:
      'Natural speech and voice cloning from a short recording. No emotion or style tags: the expression comes from the reference recording. About 2-3.5 GB of memory.',
    license: {
      name: 'apache-2.0',
      commercialUse: true,
      url: 'https://huggingface.co/audio-cpp/Audio8-TTS-Realistic-0.6b-GGUF',
    },
    files: [
      {
        role: 'model',
        name: 'audio8-tts-realistic-0.6b-q8_0.gguf',
        url: hfResolveUrl(
          'audio-cpp/Audio8-TTS-Realistic-0.6b-GGUF',
          'b57015b9e916ede150f4b168b4b882be37ad723f',
          'audio8-tts-realistic-0.6b-q8_0.gguf',
        ),
        bytes: 1429460800,
        sha256: 'e8a2402b50341b12316f94e78afd8b69d38010c5d3ba3878d64ca8f9ea90a930',
      },
    ],
    requirements: { ramGb: 4 },
    speech: {
      clone: true,
      voiceDesign: false,
      nonVerbalTags: [],
      // audio.cpp documents these; the author's notes also list Portuguese (23 languages in all).
      // Nobody has listened to Portuguese yet, so it is advertised but not marked as verified.
      languages: ['auto', 'en', 'pt', 'es', 'fr', 'de', 'it', 'nl', 'pl', 'ja', 'ko', 'zh', 'yue'],
      verifiedLanguages: [],
      maxReferenceSeconds: 15,
      sampleRate: 44100,
      controls: AUDIO8_CONTROLS,
    },
  },
  {
    id: 'omnivoice-q8',
    kind: 'tts',
    engine: 'audiocpp',
    family: 'omnivoice',
    name: 'OmniVoice',
    description:
      'Multilingual speech (646+ languages advertised), cloning, voice design from a description, and non-verbal tags such as [laughter] and [sigh]. NON-COMMERCIAL licence.',
    license: {
      name: 'cc-by-nc',
      commercialUse: false,
      url: 'https://huggingface.co/k2-fsa/OmniVoice#license',
      notes:
        'The weights are CC-BY-NC (not for commercial use). The embedded audio tokenizer is under the Boson Higgs Audio 2 Community License ' +
        '(https://huggingface.co/bosonai/higgs-audio-v2-tokenizer/blob/main/LICENSE): "Built with Higgs Materials licensed from Boson AI USA, Inc.", ' +
        'products above 100,000 annual active users need Boson\'s permission, and its Acceptable Use Policy applies.',
    },
    files: [
      {
        role: 'model',
        name: 'omnivoice-q8_0.gguf',
        url: hfResolveUrl('audio-cpp/audio.cpp-gguf', 'd10b30545a7488e023baf7e34833c26a431734d7', 'OmniVoice-GGUF/omnivoice-q8_0.gguf'),
        bytes: 1350296096,
        sha256: '0e5a721edd1b08d9067ef66f40ded609a6b14f5a8445c703f9869736cabd350a',
      },
    ],
    requirements: { ramGb: 4 },
    speech: {
      clone: true,
      voiceDesign: true,
      nonVerbalTags: OMNIVOICE_TAGS,
      // 646+ languages are advertised; the code list is the runtime's, so the catalog does not copy it.
      languages: ['auto', '*'],
      verifiedLanguages: [],
      // Not measured on this model: the same conservative limit as Audio8 (longer references run the Metal codec out of memory).
      maxReferenceSeconds: 15,
      sampleRate: 24000,
      // OmniVoice samples with its own diffusion settings (steps, guidance), not these knobs: only the seed is offered.
      controls: {},
    },
  },
]
