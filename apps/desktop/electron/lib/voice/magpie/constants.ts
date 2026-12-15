import { hfResolveUrl } from "../../model-pinning"

/**
 * Magpie TTS Multilingual 357M — an optional, more natural local voice.
 *
 * Three things make it up, and none of them enters the build:
 *   - the model and the codec (GGUF), downloaded by the regular downloader from commit-pinned
 *     HuggingFace URLs (see `MAGPIE_FILES`);
 *   - the `nemo-speech` runtime (NVIDIA, Apache-2.0), a small native server downloaded on the
 *     "prepare" step from a pinned GitHub release, with its sha256 checked;
 *   - the tokenizer (~20 MB), which the runtime itself extracts from the model repository the
 *     first time it starts (that happens during "prepare" too, so speaking later is offline).
 *
 * Licence: the model and the codec are under the NVIDIA Open Model License, which allows
 * commercial use. Redistributing the weights would require shipping the licence and the
 * "Licensed by NVIDIA Corporation under the NVIDIA Open Model License" notice; the app does not
 * redistribute them — the user downloads them straight from HuggingFace.
 */

export const MAGPIE_ENGINE = "magpie"

/** Output rate of the NanoCodec the model uses. The renderer plays any rate, so no resampling. */
export const MAGPIE_SAMPLE_RATE = 22050

/** Origin repositories, pinned to a commit (a commit never changes its bytes). */
const MODEL_REPO = "nvidia/magpie_tts_multilingual_357m"
const MODEL_REVISION = "446bff55e1fe3d3aa29c771574e7d2b0fa322990"
const CODEC_REPO = "nvidia/nemo-nano-codec-22khz-1.89kbps-21.5fps"
const CODEC_REVISION = "fc00890b604aa2de298d2641ffc6c5f6caf8c4d7"

/** Repository the runtime pulls the tokenizer from (the indexed name it knows). */
export const MAGPIE_TOKENIZER_REPO = MODEL_REPO

/** File names inside `<models>/magpie-tts/`. */
export const MAGPIE_MODEL_FILE = "magpie.q8_0.gguf"
export const MAGPIE_CODEC_FILE = "codec.f16.gguf"

/** The two files the downloader fetches (the runtime and the tokenizer come in "prepare"). */
export const MAGPIE_FILES = [
  {
    path: MAGPIE_MODEL_FILE,
    url: hfResolveUrl(MODEL_REPO, MODEL_REVISION, "magpie_tts_multilingual_357m.v2607.q8_0.gguf"),
    bytes: 331812192,
    sha256: "318c8f8376a28d8fdf3ce99b67b268af843c5128367000245ae30a1398c50cf9",
  },
  {
    path: MAGPIE_CODEC_FILE,
    url: hfResolveUrl(CODEC_REPO, CODEC_REVISION, "nemo_nano_codec_22khz_1.89kbps_21.5fps.decoder.f16.gguf"),
    bytes: 78823104,
    sha256: "cc86d36d821a27cdc1d4ef600a3e2b0dabe76e88fcc2a8652d9543134c07ef2d",
  },
]

/** Languages Magpie speaks, as the BCP-47 tags the runtime expects, by the short code Orbit uses. */
export const MAGPIE_LANGS: Record<string, string> = {
  pt: "pt-BR",
  en: "en-US",
  es: "es-ES",
  fr: "fr-FR",
  de: "de-DE",
  it: "it-IT",
  ko: "ko-KR",
  vi: "vi-VN",
  hi: "hi-IN",
  ar: "ar-SA",
}

/** BCP-47 tag for an Orbit language code, or null when Magpie cannot speak it. */
export function magpieLanguage(lang: string | undefined): string | null {
  if (!lang) return null
  return MAGPIE_LANGS[lang.toLowerCase().slice(0, 2)] ?? null
}

/** Release of the `nemo-speech` runtime the app downloads. */
export const RUNTIME_VERSION = "0.3.1"
const RUNTIME_BASE = `https://github.com/NVIDIA/NeMo-Speech.cpp/releases/download/v${RUNTIME_VERSION}`

export interface RuntimeArchive {
  /** File name of the archive; the folder it extracts into is the same name without the extension. */
  name: string
  url: string
  bytes: number
  sha256: string
}

/**
 * The runtime build for this machine, or null when NVIDIA publishes none (Intel Macs, Linux).
 * Apple Silicon uses the Metal build — the CPU one is several times slower for this model.
 */
export function runtimeArchiveFor(platform: NodeJS.Platform, arch: string): RuntimeArchive | null {
  if (platform === "darwin" && arch === "arm64") {
    return archive("nemo-speech-0.3.1-macos-aarch64-metal.tar.gz", 7251038, "97f776f7dfb2c17c591105b1fab5125908ce7ac235d8d34fe0193e47595df326")
  }
  if (platform === "win32" && arch === "x64") {
    return archive("nemo-speech-0.3.1-windows-x86_64-vulkan.zip", 22426828, "3427c6c73003fbb68faa6ff1c0a71adabf22a1814688da6bde05ed8a144a91ea")
  }
  return null
}

function archive(name: string, bytes: number, sha256: string): RuntimeArchive {
  return { name, url: `${RUNTIME_BASE}/${name}`, bytes, sha256 }
}

/** Folder an archive extracts into (its own name without `.tar.gz` / `.zip`). */
export function archiveFolder(name: string): string {
  return name.replace(/\.(tar\.gz|zip)$/, "")
}
