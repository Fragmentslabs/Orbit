import type { ImageModelInfo } from '@shared/image-gen'

/**
 * The model to use: for a request with pictures, one that can take them (most references
 * first); otherwise the one the person used last, else the first installed.
 */
export function pickGenerator(
  models: ImageModelInfo[],
  recentModelIds: string[],
  need: { references: number },
): ImageModelInfo | null {
  const usable = models.filter((m) => m.spec.kind === 'generator' && m.state === 'installed' && m.spec.generator)
  const capable = need.references > 0 ? usable.filter((m) => (m.spec.generator?.edit?.references ?? 0) > 0) : usable
  if (capable.length === 0) return null
  if (need.references > 0) {
    return [...capable].sort((a, b) => (b.spec.generator?.edit?.references ?? 0) - (a.spec.generator?.edit?.references ?? 0))[0]
  }
  for (const id of recentModelIds) {
    const found = capable.find((m) => m.spec.id === id)
    if (found) return found
  }
  return capable[0]
}
