import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { SessionOpenOptions } from '../../types'

/**
 * The command line and the temporary files of one Claude Code session.
 *
 * Flags were checked against Claude Code 2.1.317. The settings that matter:
 * - `--system-prompt-snapshot off`: by default the CLI records the system prompt on the
 *   first request and reuses it on every resume, so a changed profile or memory would
 *   never reach the model.
 * - `--strict-mcp-config`: the only MCP server is Orbit's bridge. The MCP servers in the
 *   person's own Claude settings would give two computers two different tool sets.
 * - `--permission-prompt-tool stdio`: a permission request comes to Orbit as a control
 *   message, so the person answers it in the chat card they already know.
 */

/**
 * The only built-in tools of Claude Code that stay on. Orbit has its own files, shell, todo,
 * browser, memory and skills tools, with its permission cards and revert journal, so the
 * built-in ones would be a second, worse way to do the same. What stays has no Orbit
 * equivalent: web search and fetch, subagents (`Task`), and `ToolSearch`, which the CLI
 * needs to find MCP tools when it defers a long list.
 */
export const CLAUDE_BUILT_IN_TOOLS = ['Task', 'WebSearch', 'WebFetch', 'ToolSearch']

/** Belt and braces: tools to refuse by name even if a CLI update adds them to the set above. */
export const CLAUDE_DISALLOWED_TOOLS = [
  'AskUserQuestion',
  'TodoWrite',
  'Bash',
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'Glob',
  'Grep',
  'NotebookEdit',
  'Skill',
  'EnterPlanMode',
  'ExitPlanMode',
  'EnterWorktree',
  'ExitWorktree',
  'CronCreate',
  'CronDelete',
  'CronList',
  'ScheduleWakeup',
  'PushNotification',
  'RemoteTrigger',
  'SendMessage',
  'Artifact',
  'ArtifactComments',
  'ArtifactData',
  'DesignSync',
]

export interface ClaudeLaunch {
  args: string[]
  /** Folder with the MCP config file (it holds the bridge bearer): removed when the session ends. */
  tempDir: string
  /** The id the session runs under. A new session gets a fresh one; a resume keeps its own. */
  sessionId: string
}

export async function buildClaudeLaunch(options: SessionOpenOptions): Promise<ClaudeLaunch> {
  const tempDir = path.join(os.tmpdir(), 'orbit-runtimes', randomUUID())
  await mkdir(tempDir, { recursive: true, mode: 0o700 })
  const sessionId = options.resumeNativeSessionId ?? randomUUID()

  const args = [
    '--print',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--model',
    options.modelId,
    '--system-prompt-snapshot',
    'off',
    '--permission-mode',
    'default',
  ]
  if (options.effort) args.push('--effort', options.effort)
  args.push(options.resumeNativeSessionId ? '--resume' : '--session-id', sessionId)

  if (options.oneShot) {
    // One question, one answer: no tools, no saved session, only Orbit's instructions.
    args.push('--tools', '', '--no-session-persistence', '--setting-sources', '', '--strict-mcp-config')
    if (options.instructions) args.push('--system-prompt', options.instructions)
  } else {
    args.push('--permission-prompt-tool', 'stdio', '--setting-sources', 'user,project', '--strict-mcp-config')
    args.push('--tools', CLAUDE_BUILT_IN_TOOLS.join(','), '--disallowedTools', ...CLAUDE_DISALLOWED_TOOLS)
    // One Orbit tool is one tool: Bash, Read, Write, Edit, Glob and Grep come from the bridge only.
    if (options.instructions) args.push('--append-system-prompt', options.instructions)
    if (options.mcpServers.length > 0) {
      const file = path.join(tempDir, 'mcp.json')
      const mcpServers = Object.fromEntries(
        options.mcpServers.map((server) => [server.name, { type: 'http', url: server.url, headers: server.headers }]),
      )
      await writeFile(file, JSON.stringify({ mcpServers }), { mode: 0o600 })
      args.push('--mcp-config', file)
    }
    for (const dir of options.extraDirectories) args.push('--add-dir', dir)
  }
  return { args, tempDir, sessionId }
}

export async function removeLaunchFiles(launch: ClaudeLaunch): Promise<void> {
  await rm(launch.tempDir, { recursive: true, force: true }).catch(() => undefined)
}
