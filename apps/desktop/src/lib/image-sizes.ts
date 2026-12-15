import type { ImageAspect, ImageModelSpec, ImageRecord } from "@shared/image-gen"

/** Aspect ratios the composer offers (width:height). */
export const ASPECTS: ImageAspect[] = ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16"]

function snap(value: number, multiple: number): number {
  return Math.max(multiple, Math.round(value / multiple) * multiple)
}

/** Width and height for an aspect ratio with the LONGEST side at `longSide` (rounded to the model's multiple). */
export function sizeForAspect(aspect: ImageAspect, longSide: number, multiple: number): { width: number; height: number } {
  const [w, h] = aspect.split(":").map(Number)
  const long = snap(longSide, multiple)
  const short = snap((long * Math.min(w, h)) / Math.max(w, h), multiple)
  return w >= h ? { width: long, height: short } : { width: short, height: long }
}

/** Longest sides worth offering for a model: its draft size and the steps up to its maximum. */
export function sizeChoices(spec: ImageModelSpec): number[] {
  const traits = spec.generator
  if (!traits) return []
  const all = [traits.nativeSize, 768, 1024].filter((n) => n >= traits.nativeSize && n <= traits.maxSize)
  return [...new Set(all.map((n) => snap(n, traits.sizeMultiple)))].sort((a, b) => a - b)
}

/** Seconds the last image of this model at about this size took, or null when there is none yet. */
export function estimateSeconds(history: ImageRecord[], modelId: string, longSide: number): number | null {
  const same = history.find(
    (r) => r.origin === "generated" && r.modelId === modelId && Math.max(r.width, r.height) === longSide && r.durationMs > 0,
  )
  return same ? Math.max(1, Math.round(same.durationMs / 1000)) : null
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}
