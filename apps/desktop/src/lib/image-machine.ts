import type { ImageModelFit } from "@shared/image-gen"

/** Why local image generation may be a poor experience on this computer. */
export type MachineNotice = "memory" | "cpu" | "both"

/**
 * The engine uses the GPU only on macOS (Metal); on Linux and Windows it is a CPU build for
 * now. Memory is judged by how the recommended model fits the machine: anything but
 * "comfortable" means it will swap or not load. `null` = nothing to warn about.
 */
export function machineNotice(platform: string, recommendedFit: ImageModelFit | undefined): MachineNotice | null {
  const cpuOnly = platform !== "darwin"
  const lowMemory = recommendedFit !== undefined && recommendedFit !== "comfortable"
  if (cpuOnly && lowMemory) return "both"
  if (lowMemory) return "memory"
  if (cpuOnly) return "cpu"
  return null
}
