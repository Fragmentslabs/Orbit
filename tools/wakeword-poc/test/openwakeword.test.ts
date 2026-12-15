import fs from "node:fs"
import path from "node:path"
import { describe } from "node:test"
import { wakeWordConformance } from "./support/conformance.ts"
import { root } from "../src/eval/candidates.ts"
import { OpenWakeWordDetector, loadHead } from "../src/adapters/openwakeword-detector.ts"
import { loadFeatureModels } from "../src/adapters/openwakeword-features.ts"

// The head is trained locally (python/train_head.py) and git-ignored: skip when it is not there.
const head = path.join(root, "models/oww-head.json")
const mdir = path.join(root, "models/openwakeword")
if (!fs.existsSync(head) || !fs.existsSync(path.join(mdir, "embedding_model.onnx"))) {
  describe("WakeWordDetector conformance: openWakeWord head", { skip: "models/oww-head.json not trained" }, () => {})
} else {
  wakeWordConformance(
    "openWakeWord head",
    async () =>
      OpenWakeWordDetector.create({
        id: "oww-orbit-head",
        models: await loadFeatureModels(path.join(mdir, "melspectrogram.onnx"), path.join(mdir, "embedding_model.onnx"), 1),
        head: loadHead(head),
        threshold: 0.95,
      }),
    { positive: { voice: "Samantha", text: "Hey Orbit" } },
  )
}
