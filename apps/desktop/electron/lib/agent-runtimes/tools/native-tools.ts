/**
 * The tools that a CLI owns (shell, file edits, search), seen with Orbit's names.
 *
 * Orbit's permission rules, the tool cards and the revert journal all know `bash`,
 * `write`, `edit` with `command` and `filePath` inputs. A driver maps its CLI's own
 * names and fields here once, so those parts of the app need no per-CLI code.
 */

export interface OrbitToolCall {
  name: string
  input: Record<string, unknown>
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** Claude Code's built-in tools. Anything not listed keeps its own name and input. */
export function claudeNativeCall(toolName: string, rawInput: unknown): OrbitToolCall {
  const input = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>
  const filePath = text(input.file_path) ?? text(input.notebook_path) ?? text(input.path)
  switch (toolName) {
    case 'Bash':
      return { name: 'bash', input }
    case 'Write':
      return { name: 'write', input: { ...input, filePath } }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { name: 'edit', input: { ...input, filePath } }
    case 'Read':
      return { name: 'read', input: { ...input, filePath } }
    case 'Glob':
      return { name: 'glob', input }
    case 'Grep':
      return { name: 'grep', input }
    case 'WebFetch':
      return { name: 'webfetch', input }
    case 'WebSearch':
      return { name: 'websearch', input }
    default:
      return { name: toolName, input }
  }
}

/** The ACP tool `kind` values (read, edit, execute...) as Orbit tool names. */
export function acpNativeCall(
  kind: string | undefined,
  title: string | undefined,
  rawInput: unknown,
  locations: readonly { path?: string }[] | undefined,
): OrbitToolCall {
  const input = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>
  const filePath = text(input.filePath) ?? text(input.file_path) ?? text(input.path) ?? text(locations?.[0]?.path)
  switch (kind) {
    case 'execute':
      return { name: 'bash', input: { ...input, command: text(input.command) ?? text(title) ?? '' } }
    case 'edit':
      return { name: 'edit', input: { ...input, filePath } }
    case 'delete':
    case 'move':
      return { name: 'edit', input: { ...input, filePath } }
    case 'read':
      return { name: 'read', input: { ...input, filePath } }
    case 'search':
      return { name: 'grep', input }
    case 'fetch':
      return { name: 'webfetch', input }
    default:
      return { name: text(title) ?? kind ?? 'tool', input }
  }
}

/** The file that a native call writes, for the revert journal. Null for a call that only reads. */
export function writtenFile(call: OrbitToolCall): string | null {
  if (call.name !== 'write' && call.name !== 'edit') return null
  return text(call.input.filePath) ?? null
}
