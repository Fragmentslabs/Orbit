import fsp from 'node:fs/promises'
import path from 'node:path'

/** Reads a small JSON file; anything missing or unreadable is `fallback` (the file is a cache of choices, not data to lose). */
export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

/** Writes through a temporary file so a crash never leaves half a JSON behind. */
export async function writeJson(file: string, value: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await fsp.writeFile(tmp, JSON.stringify(value, null, 2))
  await fsp.rename(tmp, file)
}
