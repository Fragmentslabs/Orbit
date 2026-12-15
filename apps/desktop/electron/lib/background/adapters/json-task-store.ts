import { readJson, writeJson } from '../../storage'
import type { TaskRecord } from '../domain/task'
import type { TaskStore } from '../ports/store'

const KEY = 'background-tasks'

/** Keeps the small task state in Orbit's own storage (one JSON file, a few hundred bytes per task). */
export class JsonTaskStore implements TaskStore {
  async load(): Promise<TaskRecord[]> {
    const stored = await readJson<TaskRecord[]>(KEY)
    return Array.isArray(stored) ? stored : []
  }
  async save(records: readonly TaskRecord[]): Promise<void> {
    await writeJson(KEY, records)
  }
}
