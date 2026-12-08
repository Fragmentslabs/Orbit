import type { Tool } from 'ai'

/**
 * An Orbit tool's result as MCP content. A tool with `toModelOutput` (a
 * screenshot, a sheet) gets the same content an API model would get, images
 * included; any other result goes as text.
 */

export type McpContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }

export interface McpToolResult {
  content: McpContent[]
  isError?: boolean
}

function base64Of(data: unknown): string | null {
  if (typeof data === 'string') return data.replace(/^data:[^;]+;base64,/, '')
  if (data instanceof Uint8Array) return Buffer.from(data).toString('base64')
  if (data && typeof data === 'object' && 'type' in data) {
    const tagged = data as { type: string; data?: unknown }
    if (tagged.type === 'data') return base64Of(tagged.data)
  }
  return null
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === undefined) return 'Done.'
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function contentPart(part: Record<string, unknown>): McpContent {
  const type = String(part.type)
  if (type === 'text') return { type: 'text', text: String(part.text ?? '') }
  const mediaType = typeof part.mediaType === 'string' ? part.mediaType : ''
  if (mediaType.startsWith('image/') && ['image-data', 'file-data', 'media', 'file'].includes(type)) {
    const data = base64Of(part.data)
    if (data) return { type: 'image', data, mimeType: mediaType }
  }
  if (type === 'image-url' || type === 'file-url') return { type: 'text', text: `[image: ${String(part.url ?? '')}]` }
  return { type: 'text', text: `[${type} content]` }
}

/** A `ToolResultOutput` (what `toModelOutput` returns) as MCP content. */
export function modelOutputToMcp(output: unknown): McpToolResult {
  if (!output || typeof output !== 'object' || !('type' in output)) return { content: [{ type: 'text', text: textOf(output) }] }
  const typed = output as { type: string; value?: unknown; reason?: string }
  switch (typed.type) {
    case 'text':
      return { content: [{ type: 'text', text: String(typed.value ?? '') }] }
    case 'json':
      return { content: [{ type: 'text', text: textOf(typed.value) }] }
    case 'error-text':
      return { content: [{ type: 'text', text: String(typed.value ?? '') }], isError: true }
    case 'error-json':
      return { content: [{ type: 'text', text: textOf(typed.value) }], isError: true }
    case 'execution-denied':
      return { content: [{ type: 'text', text: typed.reason ?? 'The call was denied.' }], isError: true }
    case 'content':
      return {
        content: Array.isArray(typed.value)
          ? (typed.value as Record<string, unknown>[]).map(contentPart)
          : [{ type: 'text', text: textOf(typed.value) }],
      }
    default:
      return { content: [{ type: 'text', text: textOf(output) }] }
  }
}

export async function toolResultToMcp(
  tool: Tool,
  args: { toolCallId: string; input: unknown; output: unknown },
): Promise<McpToolResult> {
  if (tool.toModelOutput) {
    const modelOutput = await tool.toModelOutput(args as never)
    return modelOutputToMcp(modelOutput)
  }
  return { content: [{ type: 'text', text: textOf(args.output) }] }
}
