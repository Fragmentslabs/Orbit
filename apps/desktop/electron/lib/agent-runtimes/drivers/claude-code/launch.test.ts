import { afterEach, describe, expect, it } from 'vitest'
import { buildClaudeLaunch, CLAUDE_BUILT_IN_TOOLS, removeLaunchFiles, type ClaudeLaunch } from './launch'

let launch: ClaudeLaunch | undefined
afterEach(async () => {
  if (launch) await removeLaunchFiles(launch)
  launch = undefined
})

const options = { orbitSessionId: 's', cwd: '/tmp', extraDirectories: [], modelId: 'sonnet', instructions: 'rules', mcpServers: [] }

describe('buildClaudeLaunch', () => {
  it('leaves Orbit tools as the only files, shell and todo tools of a chat session', async () => {
    launch = await buildClaudeLaunch(options)
    const at = launch.args.indexOf('--tools')
    expect(launch.args[at + 1]).toBe(CLAUDE_BUILT_IN_TOOLS.join(','))
    for (const name of ['Bash', 'Read', 'Write', 'Edit']) expect(CLAUDE_BUILT_IN_TOOLS).not.toContain(name)
    expect(launch.args).toContain('--disallowedTools')
  })

  it('passes the reasoning effort the chat asked for', async () => {
    launch = await buildClaudeLaunch({ ...options, effort: 'high' })
    expect(launch.args.slice(launch.args.indexOf('--effort'), launch.args.indexOf('--effort') + 2)).toEqual(['--effort', 'high'])
  })
})
