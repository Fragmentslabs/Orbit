# Smart Turn v3 turn detector

`SmartTurnDetector` implements the `TurnDetector` port of `@orbit/voice-call` on top of the open
Smart Turn v3 audio model (Pipecat project). It looks at the last 8 s of the person's audio and
says whether the pause is the end of the turn or a breath.

```ts
import { SmartTurnDetector, OnnxSmartTurnRunner, downloadSmartTurnModel, smartTurnModelPath } from './turn'

await downloadSmartTurnModel(app.getPath('userData')) // no-op when already installed
const detector = new SmartTurnDetector(new OnnxSmartTurnRunner({ modelPath: smartTurnModelPath(userData) }))
```

- `mel-features.ts`, `fft.ts`, `mel-filterbank.ts`: Whisper-style log-mel features in pure TS
  (80 mels, 16 kHz, n_fft 400, hop 160, mixed-radix FFT). Input is left-padded with zeros /
  trimmed to exactly 8 s and normalised to zero mean, unit variance before the transform.
- `resample.ts`: any sample rate to 16 kHz (windowed sinc).
- `smart-turn-detector.ts`: the adapter. The inference engine is injected (`SmartTurnRunner`), so
  tests need no ONNX. No audio, or under 300 ms, gives `{ complete: false, confidence: 0 }`:
  wrongly cutting the person off is worse than waiting for the call's silence timeout.
- `onnx-runner.ts`: `onnxruntime-node`, CPU, 1 thread by default, loaded lazily on first use.
- `smart-turn-model.ts` + `smart-turn-model.json`: pinned download (Hugging Face commit, size and
  sha256, checked before the `.part` file is renamed) into `<userData>/voice/models/smart-turn-v3/`.
  Update the manifest only together with a new full 40-hex commit.

## Licence

The model repository declares **BSD-2-Clause** (README metadata of `pipecat-ai/smart-turn-v3`).
The page does not state the licences of the training datasets; the model is distributed
downloaded on demand, not bundled in the installer.

## Validation and latency

Reference outputs in `fixtures/reference.json` come from the Pipecat Python implementation used as a
black box (`fixtures/generate_reference.py`). Features match with a max abs error of 2.7e-5; the
end-to-end probability matches within 1.1e-3 (int8 model, float32 inputs).

Measured on the dev laptop (Windows, 1 CPU thread): feature extraction about 31-35 ms per 8 s
window, ONNX inference about 105-125 ms, about 155-165 ms in total per verdict.
