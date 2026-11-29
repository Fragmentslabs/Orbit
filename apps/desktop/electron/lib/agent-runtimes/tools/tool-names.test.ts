import { describe, expect, it } from 'vitest'
import { bridgeToolName } from './tool-names'

describe('bridgeToolName', () => {
  it.each([
    ['mcp__orbit__echo_word', 'echo_word'],
    ['orbit_echo_word', 'echo_word'],
    ['mcp_orbit_echo_word', 'echo_word'],
    ['Run mcp_orbit_echo_word', 'echo_word'],
  ])('reads %s as the Orbit tool %s', (reported, tool) => {
    expect(bridgeToolName(reported)).toBe(tool)
  })

  it('leaves the CLI own tools alone', () => {
    expect(bridgeToolName('Run run_command')).toBeNull()
    expect(bridgeToolName('read_file')).toBeNull()
  })
})
