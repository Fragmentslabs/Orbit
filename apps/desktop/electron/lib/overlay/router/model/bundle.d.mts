export const ROUTER_BUNDLE_DIR: string
export const ROUTER_BUNDLE_META: string
export class RouterBundleError extends Error {}
export interface PinnedModelFile {
  path: string
  bytes: number
  sha256: string
}
export interface BundleManifest {
  id: string
  temperature: number
  threshold: number
  maxTokens: number
  files: PinnedModelFile[]
}
export function sha256File(file: string): Promise<string>
export function checkFile(file: string, spec: { bytes: number; sha256: string }): Promise<{ ok: boolean; reason?: string }>
export function resolveSource(sourceConfig: { source?: string | null } | null | undefined, env?: Record<string, string | undefined>): string | null
export function bundleRouterModel(options: {
  manifest: BundleManifest
  sourceConfig: { source?: string | null } | null
  env?: Record<string, string | undefined>
  dest: string
  soft?: boolean
  fetchImpl?: typeof fetch
  log?: (message: string) => void
}): Promise<{ status: 'bundled' | 'unchanged' | 'skipped'; bytes?: number; reason?: string }>
export function printChecksums(manifest: BundleManifest, dir: string, log?: (message: string) => void): Promise<PinnedModelFile[]>
