import fsp from 'node:fs/promises'
import type { ImageModelSpec } from '@shared/image-gen'
import { specProblems } from '../../domain/model-rules'
import type { ModelCatalogPort } from '../../ports/storage'

/**
 * The catalog the app ships, plus the models the person declared in `custom-models.json`
 * (an array of `ImageModelSpec`). That file is how a model is tried without touching the code:
 * point `files[].localPath` at weights already on disk, set `engine`, the role of each file and
 * its defaults, and it appears in the list.
 *
 * Invalid entries are not thrown at the person and do not hide the rest: they are collected in
 * `problems()` so the screen (or the dev script) can say what to fix. A custom id that repeats a
 * built-in one is refused: the built-in wins, so a typo cannot silently replace a model.
 */
export class LayeredCatalog implements ModelCatalogPort {
  private cache: { specs: ImageModelSpec[]; problems: string[] } | null = null

  constructor(
    private readonly builtin: ImageModelSpec[],
    private readonly customFile?: string,
  ) {}

  /** Re-reads `custom-models.json` on the next call (after the person edited it). */
  refresh(): void {
    this.cache = null
  }

  private async load(): Promise<{ specs: ImageModelSpec[]; problems: string[] }> {
    if (this.cache) return this.cache
    const specs = [...this.builtin]
    const problems: string[] = []
    const known = new Set(specs.map((spec) => spec.id))

    let raw: unknown = []
    if (this.customFile) {
      try {
        raw = JSON.parse(await fsp.readFile(this.customFile, 'utf8'))
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          problems.push(`${this.customFile}: ${(err as Error).message}`)
        }
      }
    }
    if (!Array.isArray(raw)) {
      problems.push('custom-models.json must be an array of model declarations')
      raw = []
    }
    for (const entry of raw as ImageModelSpec[]) {
      const candidate: ImageModelSpec = { ...entry, origin: 'custom' }
      const issues = specProblems(candidate)
      if (known.has(candidate.id)) issues.push(`${candidate.id}: the id is already used by another model`)
      if (issues.length > 0) {
        problems.push(...issues)
        continue
      }
      known.add(candidate.id)
      specs.push(candidate)
    }
    this.cache = { specs, problems }
    return this.cache
  }

  async list(): Promise<ImageModelSpec[]> {
    return (await this.load()).specs
  }

  async get(id: string): Promise<ImageModelSpec | undefined> {
    return (await this.load()).specs.find((spec) => spec.id === id)
  }

  /** What is wrong with the custom file (empty = all good). */
  async problems(): Promise<string[]> {
    return (await this.load()).problems
  }
}
