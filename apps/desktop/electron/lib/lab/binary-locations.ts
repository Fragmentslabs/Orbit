import fs from 'node:fs'
import path from 'node:path'

/**
 * Where the helper binary of a section is, in order of preference:
 *
 *  1. `<envDir>` — a folder the developer points at (how a build is tried before it is bundled);
 *  2. `<resources>/<folder>/` — shipped with the app (extraResources of the packaged build);
 *  3. `<app>/resources/<folder>/<platform>-<arch>/` — what the section's build script makes, read in dev;
 *  4. `<dataDir>/bin/` — dropped there by the person.
 *
 * Without any, the engine reports `engine-unavailable` with this list in the message.
 */
export interface BinaryLocations {
  /** Value of the section's `ORBIT_*_BIN_DIR` variable. */
  envDir?: string
  /** `process.resourcesPath` of a packaged app. */
  resourcesPath?: string
  /** The app folder (`apps/desktop`) in dev. */
  appPath?: string
  /** The section's folder under userData. */
  dataDir?: string
  platform: NodeJS.Platform
  arch: string
}

export function binaryCandidates(folder: string, name: string, where: BinaryLocations): string[] {
  const file = where.platform === 'win32' ? `${name}.exe` : name
  const candidates: string[] = []
  if (where.envDir) candidates.push(path.join(where.envDir, file))
  if (where.resourcesPath) candidates.push(path.join(where.resourcesPath, folder, file))
  if (where.appPath) candidates.push(path.join(where.appPath, 'resources', folder, `${where.platform}-${where.arch}`, file))
  if (where.dataDir) candidates.push(path.join(where.dataDir, 'bin', file))
  return candidates
}

/** First candidate that exists, or null. */
export function resolveBinary(
  folder: string,
  name: string,
  where: BinaryLocations,
  exists: (file: string) => boolean = (file) => fs.existsSync(file),
): string | null {
  return binaryCandidates(folder, name, where).find(exists) ?? null
}
