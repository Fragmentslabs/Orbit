# Lab: sections and the Voice section

Status: plan + implementation notes. Branch `worktree-image-gen`, nothing committed.

## Goal

The "Images" tab becomes **Lab** (pt-BR "Laboratório"): a native tab with a section switcher at
the top. Sections today: **Image** (unchanged) and **Voice** (TTS + voice cloning). Later:
Video, Sound effects, Music. Every section follows the same pattern:

1. a **port** (what the section needs from a runtime) and **adapters** (one per runtime);
2. a **catalog** of pinned, downloadable models (commit + exact bytes + sha256 per file);
3. a **tab** (the section UI inside Lab);
4. **chat tools**, registered only while the section is activated and has an installed model.

Decisions taken by the user: native (not a plugin, not a fragment); optional at install time
(a section is activated on first use; a setting hides the whole tab); same pattern per section.

## What the sections share (extracted) and what they do not

Extracted because two real cases need it (image, voice):

| Shared piece | Where | Used by |
| --- | --- | --- |
| Pinned-file model store (resumable HTTP Range download, `.part`, size + sha256 check, `localPath` files left alone) | `electron/lib/lab/model-store.ts` (`PinnedFileStore`) | image `NodeModelStore` (now a thin subclass), voice |
| Managed server process (on-demand start, health wait, idle stop, replace on model change, kill on quit) | `electron/lib/lab/server-host.ts` (`ServerHost`) | `SdServerManager`, `AudioServerManager` |
| Process helpers (`spawnLauncher`, `freePort`) | `electron/lib/lab/process.ts` | both managers |
| Binary lookup order (env dir → resources → dev build → userData/bin) | `electron/lib/lab/binary-locations.ts` | both adapters |
| Licence record + acceptance ledger (`commercialUse` flag, "accepted" persisted per model) | `packages/shared/src/lab.ts`, `electron/lib/lab/license-ledger.ts` | voice (image models are all commercial-safe today and keep their behaviour) |
| Section activation + "hide the tab" setting | `electron/lib/lab/settings.ts` | image, voice |
| Download progress / section ids types | `packages/shared/src/lab.ts` | both |

Deliberately NOT extracted: the catalog entry shape (image entries have generator traits,
voice entries have speech capabilities — the common part is the file list, which is the
store's structural input), the job/history application services (different outputs: PNG vs
WAV), the UI cards.

Image behaviour is unchanged; the image tests (826) are the regression guard.

## Voice section

`electron/lib/voice-gen/` — one folder per concern, like `image-gen`:

```
domain/       errors, voice names, WAV header reading, request resolution (pure)
ports/        SpeechEnginePort, VoiceLibraryPort, AudioConverterPort, SpeechLibraryPort, events
application/  VoiceService (models, downloads, licence, jobs, history, cloning with consent)
catalog/      builtin-models.ts (data)
adapters/     audiocpp/ (server manager + engine), fake/, node/ (voice library, history, converters)
contract/     speech-engine.contract.ts, voice-library.contract.ts (every adapter must pass)
compose.ts    the one place that knows the concrete adapters
index.ts      IPC (`speech:*`; `voice:*` belongs to the STT module) + helpers for the chat tools
```

### Ports

* `SpeechEnginePort`: `synthesize(input)`, `status()`, `release()`; cancel = the input's
  `AbortSignal`. The audio.cpp server has no cancel API, so the adapter kills the process and
  the next request starts a fresh one (same approach as `audio8-gguf/server.py`).
* `VoiceLibraryPort`: `list()`, `add(clone)`, `remove(name)`, `get(name)`. The library is app
  data (`<userData>/voice-gen/voices/<name>.wav|.txt|.json`), kept outside the engine, so the
  voices survive swapping the model or the runtime and the engine only receives
  `voiceRef` + `referenceText` per request.
* `AudioConverterPort`: any audio file → mono 24 kHz 16-bit WAV, capped at the model's
  reference limit. Adapters: macOS `afconvert`, bundled/system `ffmpeg`.

The brief lists `cloneVoice/listVoices/deleteVoice` on the engine port. They are on the
library port instead because nothing about them is runtime specific once the reference is
passed per request; `VoiceService` exposes them as one surface.

### Catalog and capabilities

`VoiceModelSpec` = the common file/licence/requirements fields + `speech` capabilities:
`clone`, `voiceDesign`, `nonVerbalTags[]`, `languages[]`, `maxReferenceSeconds`,
`sampleRate`, sampling `controls`. The UI and the chat tool offer only what the active model
declares; the tool description (the agent's prompt for it) lists only that model's tags.

Entries (all files pinned, nothing is downloaded without the user pressing Download):

* **Audio8 TTS Realistic Air 0.6B (Q8_0)** — `audio-cpp/Audio8-TTS-Realistic-0.6b-GGUF`,
  1 429 460 800 bytes, Apache-2.0, commercial OK. Clone yes, no tags, no voice design.
  audio.cpp's own docs advertise 11 languages (no pt); the model author's notes say 23 incl.
  pt-BR. **Unverified by ear**, shown as such in the UI.
* **OmniVoice Q8_0** — `audio-cpp/audio.cpp-gguf` `OmniVoice-GGUF/omnivoice-q8_0.gguf`,
  1 350 296 096 bytes, **CC-BY-NC, not commercial**; the embedded audio tokenizer is under
  the Boson Higgs Audio 2 Community License. `commercialUse: false`; the card shows the
  licence and the download needs an explicit acceptance (recorded in the ledger). Clone yes,
  voice design (`instruct`), tags `[laughter] [sigh] …`. pt-BR unconfirmed.

### Engine adapter (`audiocpp`)

`audiocpp_server --config <json> --no-ui`; config written per model into
`<userData>/voice-gen/runtime/`: `family`, `backend` (`metal` on macOS, else `cpu`),
`lazy_load: true`, models with tasks `tts` and `clon` (Audio8) or `tts` (OmniVoice). Request:
`POST /v1/audio/speech` `{ model, input, voice_ref?, reference_text?, options }`.
Behaviour ported from `audio8-gguf/server.py`: reference ≤ 15 s (longer OOMs the Metal codec),
sampling controls, retry with a new seed when the model never emits EOS, restart + one retry
on GPU OOM markers.

### Lifecycle and memory policy

* Started on the first request, stopped after **10 min idle** (configurable), killed on quit
  (`shutdownVoiceEngine`, wired next to the image engine's).
* One engine process at a time per section (model change = replace).
* **Image and Voice together on a 16 GB Mac**: the image engine holds 3–7 GB, the voice engine
  2–3.5 GB, plus the app and the OS (~4 GB reserved by `assessFit`). They can coexist, but a
  tight machine should not hold both warm. Policy: before the voice engine starts, if total
  RAM ≤ 16 GB and the image server is running, the image server is stopped first (it reloads
  on its next job); the reverse is not done (a person drawing is the longer job). Over 16 GB
  both stay warm. Implemented as a small `MemoryArbiter` hook in the compose root so neither
  section imports the other.

### Chat tools (only while Voice is activated and a model is installed)

* `speak({ text, voice?, language?, seed?, temperature?, instruct? })` → plays in the chat
  (`audioUrl`, same contract as `audio_generate`) and lands in the Lab history.
  `instruct` exists only when the active model has voice design.
* `list_voices()` → default voice + the voices the user registered.
* The agent never clones. Cloning is a UI action with a mandatory consent checkbox; the
  consent (who, when, text of the declaration) is stored in the voice's `.json`.
* Permission rules: both are native tools that spend nothing and write only to Orbit's storage,
  like `image_generate`.

### UI

Lab view = header switcher (Image | Voice | disabled "Video", "Sounds", "Music" later) + the
section body. Voice body: model picker + models dialog (size, licence, languages, capabilities,
download/cancel/remove, licence acceptance), text box, voice selector, sampling controls,
Generate/Cancel with progress, history (play, save, delete), "Clone a voice" dialog (file picker,
transcript, consent), delete voice. A section that is not activated shows an activation card;
the Lab tab cannot be hidden. The switcher sits on the right of the standard header; an old
`hidden` field in lab-settings.json is ignored.

### Remote mode

Unchanged rule: Lab is a machine-local tab and is hidden when the environment is remote.

## Not verified in this change

Real audio quality, pt-BR pronunciation of either model, and the audio.cpp build script on a
clean machine (it compiles a pinned commit; run `npm run audiocpp:build`).

## Addendum (final pass)

- The audio engine build (`npm run audiocpp:build`) is wired into release/build scripts but deliberately NOT into `predev`: a dev run never clones or compiles without permission. In dev, point `ORBIT_AUDIO_BIN_DIR` at an existing build.
- audio.cpp documents 11 languages for `audio8_tts` and Portuguese is not among them; the catalog lists `pt` but leaves `verifiedLanguages` empty, and the tool description warns the agent.
- Verified live in the dev app (isolated profile): Lab tab, Image|Voice switcher, Voice setup cards with licence notice. Not verified: real audio quality, pt-BR pronunciation, the build script, the deployment build embedding model specs.
