import { describe, expect, it } from 'vitest'
import { isComputerTool } from './computer-tool'

describe('isComputerTool', () => {
  it('matches the Computer Use tools', () => {
    for (const name of ['cu_apps', 'cu_observe', 'cu_computer', 'cu_batch', 'computer_task']) expect(isComputerTool(name)).toBe(true)
  })

  it('does not match any other tool', () => {
    for (const name of ['bash', 'edit', 'write', 'read', 'web_fetch', 'browser_click', 'computer', 'cut_file']) expect(isComputerTool(name)).toBe(false)
  })
})
