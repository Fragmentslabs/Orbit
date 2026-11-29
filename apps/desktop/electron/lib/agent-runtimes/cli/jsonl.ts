import type { Readable, Writable } from 'node:stream'

/**
 * Newline-delimited JSON over a child's stdio: the framing of Claude Code's
 * stream-json and of ACP's JSON-RPC. A line that is not JSON is passed to
 * `onGarbage` (a CLI can print a warning to stdout) instead of ending the stream.
 */
export async function* readJsonLines(
  input: Readable,
  onGarbage?: (line: string) => void,
): AsyncGenerator<unknown> {
  let buffer = ''
  for await (const chunk of input) {
    buffer += typeof chunk === 'string' ? chunk : (chunk as Buffer).toString('utf8')
    let newline = buffer.indexOf('\n')
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line) {
        const parsed = parseLine(line)
        if (parsed.ok) yield parsed.value
        else onGarbage?.(line)
      }
      newline = buffer.indexOf('\n')
    }
  }
  const rest = buffer.trim()
  if (rest) {
    const parsed = parseLine(rest)
    if (parsed.ok) yield parsed.value
    else onGarbage?.(rest)
  }
}

function parseLine(line: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(line) }
  } catch {
    return { ok: false }
  }
}

export function writeJsonLine(output: Writable, value: unknown): void {
  output.write(`${JSON.stringify(value)}\n`)
}
