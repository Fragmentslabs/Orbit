import { createHash } from 'node:crypto'

/**
 * A short hash of what a native session was opened with. When it changes, the
 * session must be opened again (or resumed with the new settings): the CLI holds
 * the instructions and the tool list for the whole session.
 */
export interface FingerprintInput {
  instructions: string
  toolNames: readonly string[]
  cwd: string
  extraDirectories: readonly string[]
}

export function sessionFingerprint(input: FingerprintInput): string {
  const hash = createHash('sha256')
  hash.update(input.instructions)
  hash.update('\0')
  hash.update([...input.toolNames].sort().join(','))
  hash.update('\0')
  hash.update(input.cwd)
  hash.update('\0')
  hash.update([...input.extraDirectories].sort().join(','))
  return hash.digest('hex').slice(0, 16)
}

/** Only the instructions: a `per-turn` driver sends them again when this changes. */
export function instructionsHash(instructions: string): string {
  return createHash('sha256').update(instructions).digest('hex').slice(0, 16)
}
