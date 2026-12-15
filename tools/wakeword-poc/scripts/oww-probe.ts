import { createRequire } from "node:module"
import path from "node:path"
const ort = createRequire(import.meta.url)("onnxruntime-node")
const dir = path.resolve(import.meta.dirname, "../models/openwakeword")
const mel = await ort.InferenceSession.create(path.join(dir, "melspectrogram.onnx"))
const emb = await ort.InferenceSession.create(path.join(dir, "embedding_model.onnx"))
const m = await mel.run({ input: new ort.Tensor("float32", new Float32Array(1760).map(() => Math.random() * 2000 - 1000), [1, 1760]) })
console.log("mel dims", m.output.dims)
const e = await emb.run({ input_1: new ort.Tensor("float32", new Float32Array(76 * 32), [1, 76, 32, 1]) })
console.log("emb dims", e.conv2d_19.dims)
