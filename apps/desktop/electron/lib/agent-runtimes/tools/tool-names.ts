/**
 * Tool names as a CLI reports them, and as Orbit knows them.
 *
 * The chat engine handles a tool result by its name (`audio_generate` plays,
 * `panel_*` opens the side panel, a piece tool shows a card on the phone). So a
 * call of an Orbit tool through the bridge must reach it with the plain Orbit
 * name, whatever prefix the CLI put on it.
 */

/** The name of the bridge server in every CLI's MCP configuration. */
export const BRIDGE_SERVER_NAME = 'orbit'

/**
 * The Orbit tool behind a name the CLI reported, or null when it is not a bridge
 * tool. Claude Code says `mcp__orbit__<tool>`; OpenCode says `orbit_<tool>`; Antigravity says `mcp_orbit_<tool>`.
 */
export function bridgeToolName(title: string, server = BRIDGE_SERVER_NAME): string | null {
  // Antigravity titles a call `Run mcp_orbit_<tool>`.
  const reported = title.replace(/^Run\s+/u, '')
  for (const prefix of [`mcp__${server}__`, `mcp_${server}_`, `${server}_`, `${server}.`, `${server}/`]) {
    if (reported.startsWith(prefix) && reported.length > prefix.length) return reported.slice(prefix.length)
  }
  return null
}

/**
 * Maps a CLI's own tool names to the names Orbit's chat already draws (`bash`,
 * `read`, `edit`...), so a native call looks the same as an Orbit one. A name
 * that is not in the map stays as the CLI said it.
 */
export type NativeToolNames = Readonly<Record<string, string>>

export interface NormalizedToolName {
  name: string
  origin: 'native' | 'orbit'
}

export function normalizeToolName(reported: string, natives: NativeToolNames = {}): NormalizedToolName {
  const orbit = bridgeToolName(reported)
  if (orbit) return { name: orbit, origin: 'orbit' }
  return { name: natives[reported] ?? reported, origin: 'native' }
}
