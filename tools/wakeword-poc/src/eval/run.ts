import type { WakeWordDetection, WakeWordDetector } from "../ports/wake-word-detector.ts"

/** Feed `samples` in frames of `frame` samples; returns every detection, with the CPU time spent. */
export async function runStream(d: WakeWordDetector, samples: Int16Array, frame = 512): Promise<{ detections: WakeWordDetection[]; cpuMs: number }> {
  d.reset()
  const detections: WakeWordDetection[] = []
  const c0 = process.cpuUsage()
  for (let i = 0; i < samples.length; i += frame) detections.push(...(await d.accept(samples.subarray(i, Math.min(samples.length, i + frame)))))
  const c1 = process.cpuUsage(c0)
  return { detections, cpuMs: (c1.user + c1.system) / 1000 }
}
