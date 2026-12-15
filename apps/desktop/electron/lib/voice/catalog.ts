import { hfResolveUrl } from '../model-pinning'

/**
 * Catalog of the dictation models (STT).
 *
 * It is the source of `STT_MODELS` (the list `manifest.ts` joins with the TTS one and that the
 * core downloader consumes). Every file follows the rule in `../model-pinning.ts`: the URL is
 * pinned to a COMMIT of the origin repository (never `main`), and `bytes` / `sha256` are what
 * that commit serves. The downloader refuses a file whose size or hash differs, and
 * `model-catalogs.test.ts` fails the build if an entry stops following the rule.
 *
 * To update a model on purpose: change `revision`, then take `bytes` and `sha256` of each file
 * from `https://huggingface.co/api/models/<repo>?blobs=true` (the `lfs.sha256` of each
 * sibling). Never edit the numbers alone — they describe the commit.
 *
 * None of this goes into the repo or the build: each model is downloaded on demand to
 * `<userData>/voice/models/<id>/`.
 */

export type SttEngineKind = 'whisper' | 'parakeet' | 'cohere'

/** One file of a model. */
export interface SttModelFile {
  /** Where it lives on disk, relative to the model folder (`<models>/<id>/`). */
  path: string
  /** Path of the file inside the origin repository (defaults to the file name). */
  remote?: string
  /** Exact size, in bytes. */
  bytes: number
  /** sha256 published by the origin; required from 1 MB up (see `model-pinning.ts`). */
  sha256?: string
}

export interface SttModelDef {
  id: string
  label: string
  engine: SttEngineKind
  /** HuggingFace repository (`owner/name`) the files come from. */
  repo: string
  /** Commit of that repository. A commit never changes, which is the whole point. */
  revision: string
  /** Every file of the model. */
  files: SttModelFile[]
  /** Total download size, in bytes (the sum of `files`). */
  bytes: number
  /** The revision page at the origin (informative; the download uses `files`). */
  url: string
  /** Languages the UI can offer ("auto" = the engine detects it by itself). */
  langs: string[]
  /** Usage profile, in one line (it makes up the UI label). */
  note: string
  /** Needs a preparation step after the download before it can be used (the sherpa models fetch the VAD). */
  prepare?: boolean
}

const WHISPER_REPO = 'ggerganov/whisper.cpp'
const WHISPER_REVISION = '5359861c739e955e79d9a303bcbc70fb988958b1'

const PARAKEET_REPO = 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8'
const PARAKEET_REVISION = 'ed5d745623472f97cfc2e6c2916ee248798fc5a8'

/** Subfolder of `<models>/<id>/` where the Parakeet files live. */
export const PARAKEET_SUBDIR = 'model'
/** The files Parakeet needs, by name (the engine reads them from `<models>/<id>/model/`). */
export const PARAKEET_FILES = ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt']

const COHERE_REPO = 'handy-computer/cohere-transcribe-2.0-nano-gguf'
const COHERE_REVISION = 'e964315c3683c5c767418452ccce0819f455ac11'

/** Id of the Cohere Transcribe 2.0 nano model (Q8_0 GGUF, run by transcribe.cpp). */
export const COHERE_MODEL_ID = 'cohere-transcribe-2.0-nano'

/**
 * Silero VAD (slices the audio of the sherpa models) — a standalone file shared by the Parakeet models.
 *
 * This is the one entry without a commit-pinned URL: the sherpa-onnx build of Silero (644 KB) is
 * only published as a GitHub release asset, and the copies on HuggingFace are other builds of
 * the model (1.8 MB and 2.3 MB). It is therefore protected by its sha256 instead — a republished
 * asset fails loudly with "corrupted file" and never installs unknown bytes. If sherpa-onnx ever
 * publishes this build in a repository, pin it there and drop the exception in the test.
 */
export const SILERO_VAD_FILE = 'silero_vad.onnx'
export const SILERO_VAD_URL = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx'
export const SILERO_VAD_BYTES = 643854
export const SILERO_VAD_SHA256 = '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6'

/** Parakeet v3 languages (25 European languages; it detects by itself). */
const PARAKEET_LANGS = ['pt', 'auto', 'en', 'es', 'fr', 'de', 'it']

/**
 * Cohere Transcribe 2 languages (14). Without a hint the model detects the language by itself
 * ("auto"), so the UI keeps that option.
 */
const COHERE_LANGS = ['auto', 'pt', 'en', 'es', 'fr', 'de', 'it', 'nl', 'pl', 'el', 'ja', 'ko', 'zh', 'vi', 'ar']

/** Languages offered for the whisper multilingual models. */
const WHISPER_LANGS = ['pt', 'auto', 'en', 'es', 'fr', 'de', 'it', 'ja', 'zh']

function totalBytes(files: SttModelFile[]): number {
  return files.reduce((sum, file) => sum + file.bytes, 0)
}

function whisper(def: {
  id: string
  label: string
  file: string
  bytes: number
  sha256: string
  note: string
}): SttModelDef {
  const files: SttModelFile[] = [{ path: def.file, bytes: def.bytes, sha256: def.sha256 }]
  return {
    id: def.id,
    label: def.label,
    engine: 'whisper',
    repo: WHISPER_REPO,
    revision: WHISPER_REVISION,
    files,
    bytes: totalBytes(files),
    url: `https://huggingface.co/${WHISPER_REPO}/tree/${WHISPER_REVISION}`,
    langs: WHISPER_LANGS,
    note: def.note,
  }
}

const PARAKEET_MODEL_FILES: SttModelFile[] = [
  {
    path: `${PARAKEET_SUBDIR}/encoder.int8.onnx`,
    remote: 'encoder.int8.onnx',
    bytes: 652282294,
    sha256: '1afbe69c1ffdabee94755f42e4daf1d93549131a3da11356bda84fcef0f2c479',
  },
  {
    path: `${PARAKEET_SUBDIR}/decoder.int8.onnx`,
    remote: 'decoder.int8.onnx',
    bytes: 11845274,
    sha256: '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5',
  },
  {
    path: `${PARAKEET_SUBDIR}/joiner.int8.onnx`,
    remote: 'joiner.int8.onnx',
    bytes: 6355277,
    sha256: 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98',
  },
  // Small and not LFS: HuggingFace publishes no sha256 for it; the commit pin and the size cover it.
  { path: `${PARAKEET_SUBDIR}/tokens.txt`, remote: 'tokens.txt', bytes: 93939 },
]

const COHERE_MODEL_FILES: SttModelFile[] = [
  {
    path: 'cohere-transcribe-2.0-nano-Q8_0.gguf',
    bytes: 527797280,
    sha256: '2afb16bce03e75f2c25aefc3dbc0eaba8734a98a6ddb3bba50147d6b6fcbcd89',
  },
]

export const STT_MODEL_DEFS: SttModelDef[] = [
  {
    id: COHERE_MODEL_ID,
    label: 'Cohere Transcribe 2.0 nano (transcribe.cpp, CPU/GPU) — 528 MB, 14 languages, detects the language, the most accurate',
    engine: 'cohere',
    repo: COHERE_REPO,
    revision: COHERE_REVISION,
    files: COHERE_MODEL_FILES,
    bytes: totalBytes(COHERE_MODEL_FILES),
    url: `https://huggingface.co/${COHERE_REPO}/tree/${COHERE_REVISION}`,
    langs: COHERE_LANGS,
    note: '14 languages, detects the language, best accuracy and light on RAM',
    prepare: true,
  },
  whisper({
    id: 'whisper-tiny',
    label: 'Whisper tiny (whisper.cpp) — 78 MB, the fastest and the least accurate',
    file: 'ggml-tiny.bin',
    bytes: 77691713,
    sha256: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21',
    note: 'fastest; lowest accuracy',
  }),
  whisper({
    id: 'whisper-base',
    label: 'Whisper base (whisper.cpp) — 148 MB, balance between speed and accuracy',
    file: 'ggml-base.bin',
    bytes: 147951465,
    sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
    note: 'starting balance',
  }),
  whisper({
    id: 'whisper-small',
    label: 'Whisper small (whisper.cpp) — 488 MB, good accuracy beyond English',
    file: 'ggml-small.bin',
    bytes: 487601967,
    sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b',
    note: 'good accuracy beyond English',
  }),
  whisper({
    id: 'whisper-medium',
    label: 'Whisper medium (whisper.cpp) — 539 MB, high accuracy (quantized q5_0)',
    file: 'ggml-medium-q5_0.bin',
    bytes: 539212467,
    sha256: '19fea4b380c3a618ec4723c3eef2eb785ffba0d0538cf43f8f235e7b3b34220f',
    note: 'high accuracy (quantized q5_0)',
  }),
  whisper({
    id: 'whisper-large-v3-turbo',
    label: 'Whisper large-v3-turbo (whisper.cpp) — 574 MB, the most accurate (turbo q5_0)',
    file: 'ggml-large-v3-turbo-q5_0.bin',
    bytes: 574041195,
    sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
    note: 'best accuracy (turbo, quantized q5_0)',
  }),
  {
    id: 'parakeet-tdt-0.6b-v3',
    label: 'Parakeet TDT 0.6B v3 (sherpa-onnx, CPU) — 671 MB, 25 European languages, detects the language',
    engine: 'parakeet',
    repo: PARAKEET_REPO,
    revision: PARAKEET_REVISION,
    files: PARAKEET_MODEL_FILES,
    bytes: totalBytes(PARAKEET_MODEL_FILES),
    url: `https://huggingface.co/${PARAKEET_REPO}/tree/${PARAKEET_REVISION}`,
    langs: PARAKEET_LANGS,
    note: 'CPU, 25 European languages, detects the language by itself',
    prepare: true,
  },
]

/** The origin URL of one file of a model (commit-pinned). */
export function fileUrlOf(def: SttModelDef, file: SttModelFile): string {
  return hfResolveUrl(def.repo, def.revision, file.remote ?? file.path)
}

/** Every file of a model with its resolved URL — what the downloader and the catalog test read. */
export function sttFilesOf(def: SttModelDef): Array<SttModelFile & { url: string }> {
  return def.files.map((file) => ({ ...file, url: fileUrlOf(def, file) }))
}

/**
 * Whisper that fits the machine: the small one (good accuracy beyond English, ~0.5 GB) and,
 * below 7 GB of RAM, the base one. It is the rule of the recommendation (`hardware.ts`) and of the
 * engine's "Automatic" (`whisper.ts`) — a single one, so the two do not diverge.
 */
export function preferredWhisperModelId(totalMemGb: number): string {
  return totalMemGb >= 7 ? 'whisper-small' : 'whisper-base'
}

export function getSttModel(id: string | null | undefined): SttModelDef | null {
  if (!id) return null
  return STT_MODEL_DEFS.find((m) => m.id === id) || null
}

export function modelsForEngine(engine: SttEngineKind): SttModelDef[] {
  return STT_MODEL_DEFS.filter((m) => m.engine === engine)
}

/** Name of the downloaded file of a single-file model (a whisper `ggml-*.bin`). */
export function fileNameOf(def: SttModelDef): string {
  return def.files[0].path.split('/').pop() ?? `${def.id}.bin`
}
