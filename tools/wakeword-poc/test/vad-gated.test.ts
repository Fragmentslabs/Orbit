import path from "node:path"
import { wakeWordConformance } from "./support/conformance.ts"
import { buildSherpa, root, SHERPA_CANDIDATES } from "../src/eval/candidates.ts"
import { GatedDetector, SileroGate } from "../src/adapters/gated-detector.ts"
import { EnergyGate } from "../src/adapters/energy-gate.ts"

wakeWordConformance(
  "vad-gated sherpa-kws gigaspeech",
  () => new GatedDetector({ inner: buildSherpa(SHERPA_CANDIDATES["giga-all"], { threshold: 0.25, boost: 1 }), gateName: "silero", gate: new SileroGate({ model: path.join(root, "models/silero_vad.onnx") }) }),
  { positive: { voice: "Samantha", text: "Hey Orbit" } },
)

wakeWordConformance(
  "energy-gated sherpa-kws gigaspeech",
  () => new GatedDetector({ inner: buildSherpa(SHERPA_CANDIDATES["giga-all"], { threshold: 0.25, boost: 1 }), gateName: "energy", gate: new EnergyGate() }),
  { positive: { voice: "Samantha", text: "Hey Orbit" } },
)
