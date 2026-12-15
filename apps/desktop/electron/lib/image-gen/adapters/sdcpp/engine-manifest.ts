import type { PinnedFile } from '../../../lab/model-store'

/**
 * What `scripts/publish-sdcpp-manifest.mjs` writes next to the release assets and commits here
 * (`engine-manifest.json`): one entry per `<platform>-<arch>`, each file pinned by size and sha256.
 * The app downloads exactly these bytes and nothing else, so a tampered or truncated file is refused.
 */
export interface EngineManifest {
  version: string
  platforms: Record<string, Array<{ name: string; url: string; bytes: number; sha256: string }>>
}

export function manifestFiles(manifest: EngineManifest, platform: string, arch: string): PinnedFile[] {
  const entries = manifest.platforms[`${platform}-${arch}`] ?? []
  return entries.map((entry) => ({ role: entry.name, name: entry.name, url: entry.url, bytes: entry.bytes, sha256: entry.sha256 }))
}
