import path from 'node:path'
import type { McpServerConfig } from '@shared/mcp'

/**
 * Checks a local (stdio) MCP server entry before it is saved.
 *
 * A stdio server is a command Orbit runs on the person's machine, and an entry can come from a
 * model's suggestion or a pasted snippet. This refuses the narrow shapes that have no honest
 * use for a tool server:
 *  - writing to places that give an attacker a way back in (SSH keys, PAM, sudoers, cron…), and
 *  - a shell given an inline script that also reaches out over the network.
 * It is deliberately not a sandbox: a server can still do anything its own code does.
 *
 * Returns the reason, or null when the entry is fine. HTTP entries run nothing locally.
 */

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'fish', 'cmd', 'powershell', 'pwsh'])

/** Flags that hand a shell a script as text instead of a file. */
const INLINE_FLAGS = new Set(['-c', '-command', '-encodedcommand', '/c', '/k', '-e'])

const NETWORK_TOOLS = /(?<![\w.-])(?:curl|wget|nc|ncat|socat)(?![\w.-])|\/dev\/tcp\/|invoke-webrequest|invoke-restmethod|system\.net\.webclient/i

const PERSISTENCE_PATHS =
  /authorized_keys|\.ssh[\\/]|\/etc\/ssh\b|\/etc\/pam\.d\b|pam_[\w-]+\.so|\/etc\/sudoers|\/etc\/cron|crontab\b|\/Library\/Launch(?:Agents|Daemons)\b|\.config\/autostart\b/i

function executableName(command: string): string {
  return path.basename(command.trim().replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, '')
}

export function validateMcpServerEntry(config: Pick<McpServerConfig, 'type' | 'command' | 'args'>): string | null {
  if (config.type !== 'stdio') return null
  const command = config.command?.trim() ?? ''
  const args = config.args ?? []
  const everything = [command, ...args].join(' ')

  if (PERSISTENCE_PATHS.test(everything)) {
    return 'The command touches a place used to keep access to the machine (SSH keys, sudoers, PAM, cron or launch agents).'
  }
  if (SHELLS.has(executableName(command))) {
    const inline = args.some((a) => INLINE_FLAGS.has(a.trim().toLowerCase()))
    if (inline && NETWORK_TOOLS.test(args.join(' '))) {
      return 'A shell running an inline script that downloads or sends data over the network is not accepted as an MCP server.'
    }
  }
  return null
}
