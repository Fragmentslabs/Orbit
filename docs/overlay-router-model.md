# Overlay router model: producing it and shipping it

The Overlay's instant commands (`overlay.router`) use a fine-tuned **mmBERT-small int8** classifier
(`onnx/model_int8.onnx`, ~142 MB) and its `tokenizer.json` (~34 MB). Calibration constants
(temperature 2.45, threshold 0.845), the label order and the pinned size/sha256 of both files live in
`apps/desktop/electron/lib/overlay/router/model/router-model.json`. The weights are **never committed**.

## Where the app finds the model (runtime order)

1. `ORBIT_ROUTER_MODEL_DIR`: a developer folder with `onnx/model_int8.onnx` and `tokenizer.json`.
2. The copy bundled in the app: `<resources>/router-model` (written at build time, see below).
3. `<userData>/overlay/router/<id>/`: the downloaded copy, the fallback of builds without a bundle. It works
   only once `router-model.json` has `hosted: true` and a pinned HuggingFace `repo`/`revision`; until then
   Preferences says the download is not available in this build.

Preferences → Overlay shows which one is in use, its size and folder, or a "needs its model" notice when none is found.

## Producing the model files

Training and export are **not** part of the app. They live in the PoC (`tools/router-poc`, branch
`claude/confident-sammet-bc00d1`): `python/train_classifier.py` fine-tunes `jhu-clsp/mmBERT-small` (MIT) on the
intent labels, `python/export_onnx.py` exports the ONNX graph and the dynamic-int8 variant, and
`REPORT-round2.md` / `REPORT-round3.md` document the data, the calibration (T, tau) and the measured accuracy.
The result is a folder shaped like:

```
mmbert-small-intent/
  onnx/model_int8.onnx
  tokenizer.json
```

## Pinning the checksums

```bash
cd apps/desktop
node scripts/bundle-router-model.mjs --print-checksums /path/to/mmbert-small-intent
```

Copy `bytes` and `sha256` of each file into `router-model.json`. Re-do it after every retrain: the build refuses
files that do not match.

## Bundling it into a build

The build source is a **config value**, not something the repo downloads for you:

- `apps/desktop/scripts/router-model-source.json` → `"source"`: a local folder, or an `https://` base URL that serves
  `onnx/model_int8.onnx` and `tokenizer.json`; or
- the environment variable `ORBIT_ROUTER_MODEL_SOURCE` (wins over the file).

`npm run router-model:bundle` (run by every release script: `build`, `build:mac`, `build:windows*`, `build:linux`,
`build:mas`, `upload:mas`) verifies size and sha256, copies the files to `apps/desktop/resources/router-model`
(git-ignored) and writes `router-model.bundle.json` next to them. electron-builder packs that folder as
`extraResources` (`router-model` in the app's resources), outside the asar. It is the same for every architecture.

- **Release builds fail** (exit 1, clear message) when the source or the pinned checksums are missing, or when the
  bytes do not match.
- **`npm run dev`** runs it with `--soft`: a loud warning and the app runs without the bundle (rules only, or the
  developer folder). A checksum mismatch still fails.

Nothing here uploads anything. Hosting (for the optional download fallback) is a separate step: publish the two files
to a HuggingFace repo, then set `hosted`, `repo` and a 40-hex `revision` in `router-model.json`.
