import { hfResolveUrl } from "../../model-pinning"

/**
 * OmniVoice — TEMPORARY, for internal testing only.
 *
 * The weights are released under CC-BY-NC (the training data is non-commercial), so this engine
 * must NOT ship in a public release or be offered in the model catalog of one. It is here so the
 * team can compare it with Supertonic and Magpie on real machines; remove this whole folder (and
 * the places that mention `OMNIVOICE_MODEL_ID`) before releasing.
 *
 * What makes it up:
 *   - the model and the codec (GGUF), downloaded by the regular downloader from commit-pinned
 *     HuggingFace URLs (see `OMNIVOICE_FILES`);
 *   - the `tts-server` runtime (omnivoice.cpp, MIT), which is NOT hosted anywhere yet: it has to
 *     be placed in `<package>/runtime/` by hand (or pointed to with `ORBIT_OMNIVOICE_RUNTIME`);
 *   - two reference clips (`voices/female.wav`, `voices/male.wav`, ~3 s each) that the server
 *     clones, so the voice is the same on every sentence. OmniVoice has no fixed voices of its own:
 *     asking for "a female voice" draws a different timbre for each text.
 */

export const OMNIVOICE_ENGINE = "omnivoice"

/** The server streams s16le mono at this rate. */
export const OMNIVOICE_SAMPLE_RATE = 24000

const REPO = "Serveurperso/OmniVoice-GGUF"
const REVISION = "017094167b5c9ed565a5076ac9b3b93c5ecf5c73"

/** File names inside `<models>/omnivoice-tts/`. */
export const OMNIVOICE_MODEL_FILE = "omnivoice-base-Q8_0.gguf"
export const OMNIVOICE_CODEC_FILE = "omnivoice-tokenizer-Q8_0.gguf"

export const OMNIVOICE_FILES = [
  {
    path: OMNIVOICE_MODEL_FILE,
    url: hfResolveUrl(REPO, REVISION, "omnivoice-base-Q8_0.gguf"),
    bytes: 656395008,
    sha256: "2882d887921798aea13d45236556bdf8012842ab6f8cd2690943eead6289f298",
  },
  {
    path: OMNIVOICE_CODEC_FILE,
    url: hfResolveUrl(REPO, REVISION, "omnivoice-tokenizer-Q8_0.gguf"),
    bytes: 288889600,
    sha256: "75204fa566a8e30984e7a1066da6557184c9fd099c8f1bc0cb5b9415edfec255",
  },
]

/** The reference clip of each fixed voice and what is said in it (the server needs the transcript). */
export const OMNIVOICE_VOICE_REFS = {
  female: { file: "female.wav", text: "Oi! Tudo bem? Posso te ajudar com isso agora." },
  male: { file: "male.wav", text: "Oi! Tudo bem? Posso te ajudar com isso agora." },
} as const

/**
 * Language label the server takes, by the short code Orbit uses. Only languages that were listened
 * to are listed; anything else falls back to the default engine.
 */
export const OMNIVOICE_LANGS: Record<string, string> = {
  pt: "Portuguese",
  en: "English",
  es: "Spanish",
}

export function omnivoiceLanguage(lang: string | undefined): string | null {
  const code = (lang ?? "").toLowerCase().split(/[-_]/)[0]
  return OMNIVOICE_LANGS[code] ?? null
}

/**
 * How long a sentence should take to say, to catch the occasional bad generation (a clip several
 * times too long or too short). Measured on Portuguese: ~60 ms per character.
 */
export const OMNIVOICE_MS_PER_CHAR = 62
