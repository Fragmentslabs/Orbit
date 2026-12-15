import path from "node:path"
import { wakeWordConformance } from "./support/conformance.ts"
import { buildSherpa, root, SHERPA_CANDIDATES } from "../src/eval/candidates.ts"
import { VadGatedDetector } from "../src/adapters/vad-gated-detector.ts"

wakeWordConformance(
  "vad-gated sherpa-kws gigaspeech",
  () => new VadGatedDetector({ inner: buildSherpa(SHERPA_CANDIDATES["giga-all"], { threshold: 0.25, boost: 1 }), sileroModel: path.join(root, "models/silero_vad.onnx") }),
  { positive: { voice: "Samantha", text: "Hey Orbit" } },
)
