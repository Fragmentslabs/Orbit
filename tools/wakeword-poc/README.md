# wakeword-poc

Isolated proof of concept for the Overlay 2.0 stand-by mode (`docs/overlay-2-plan.md`, phase 4): a local
wake word "Orbit" for Portuguese (pt-BR) and English speakers. It touches nothing under `apps/`.
The write-up (pt-BR) is in [`REPORT.md`](REPORT.md).

**It never records and never listens.** All audio is synthesised from text (macOS `say` and the app's
Supertonic voices). `scripts/live-mic-check.ts` exists for a future, user-run test with a real microphone;
it is disabled by default and nothing in this folder runs it.

## Layout

| Path | What |
|---|---|
| `src/ports/wake-word-detector.ts` | The `WakeWordDetector` port (PCM16 16 kHz frames in, detections out) |
| `src/adapters/sherpa-kws-detector.ts` | sherpa-onnx open-vocabulary keyword spotting (Node binding already used by the app) |
| `src/adapters/openwakeword-*.ts` | openWakeWord feature front-end (ONNX) and a custom "orbit" head trained here |
| `src/adapters/vad-gated-detector.ts` | Decorator: Silero VAD gate in front of any detector |
| `test/` | Conformance suite every adapter must pass (fixtures synthesised with `say`, nothing committed) |
| `scripts/` | Dataset planner, TTS renderer, evaluation, benchmark, analysis |
| `python/train_head.py` | numpy-only trainer for the openWakeWord head |
| `results/` | Raw JSON of each run and the generated summaries (small, committed) |
| `models/`, `audio/` | Git-ignored: downloaded models and generated audio |

## Reproduce

Needs Node >= 22.18, macOS (for `say`), and the Supertonic models the app downloads
(`~/Library/Application Support/Orbit Dev/voice/models/supertonic-3`, or set `SUPERTONIC_ASSETS`).

```sh
npm ci
npm run download                       # model files, once (sha256 checked); the only network use
python3 -m venv .venv && .venv/bin/pip install sentencepiece==0.2.0 numpy==2.0.2
node --experimental-transform-types scripts/plan-jobs.ts      # audio/jobs.jsonl (deterministic)
node --experimental-transform-types scripts/gen-audio.ts say 8
for i in 0 1 2; do node --experimental-transform-types scripts/gen-audio.ts supertonic $i 3 & done; wait
node --experimental-transform-types scripts/finalize.ts       # audio/manifest.json
npm test                                                      # conformance suite
scripts/ev.sh giga-pt 0.3 1.0 --neg-conds clean,laptop       # one detector configuration (results/runs/, git-ignored)
scripts/ev.sh giga-all 0.3 1.0 --gate energy                  # same behind the energy gate (or --gate silero)
node --experimental-transform-types scripts/oww-extract.ts 0 3   # openWakeWord head: features (3 shards) ...
.venv/bin/python -I python/train_head.py models/oww-train models/oww-head.json   # ... training ...
node --experimental-transform-types scripts/eval-oww.ts trials   # ... evaluation on held-out voices (+ `neg`), then oww-threshold.ts
node --experimental-transform-types scripts/bench.ts 90       # CPU/RSS benchmark -> results/bench.json
node --experimental-transform-types scripts/compare.ts giga-pt_t0.3_b1 ...   # results/comparison.md
```

Pinned: `sherpa-onnx-node` 1.13.8, `onnxruntime-node` 1.30.0, `sentencepiece` 0.2.0, `numpy` 2.0.2.

`results/raw/final-runs.tar.gz` holds the raw per-trial JSON behind `results/comparison.md`.
