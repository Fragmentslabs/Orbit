import { describe, expect, it } from 'vitest'
import { assess, isForbidden } from './rules'

describe('background_run in the permission rules', () => {
  it('is judged as the shell command it wraps', () => {
    expect(assess('background_run', { title: 't', command: 'ls' }, '/p')).toEqual(assess('bash', { command: 'ls' }, '/p'))
    const risky = assess('background_run', { title: 't', command: 'git push --force origin main' }, '/p')
    expect(risky).toEqual(assess('bash', { command: 'git push --force origin main' }, '/p'))
    expect(risky).not.toBeNull()
  })

  it('keeps the hard block: rm -rf on the root cannot be run through the wrapper', () => {
    expect(isForbidden('bash', { command: 'rm -rf /' }, '/p')).toBe(true)
    expect(isForbidden('background_run', { title: 't', command: 'rm -rf /' }, '/p')).toBe(true)
  })

  it('is judged as the wrapped tool, so a write still asks', () => {
    const direct = assess('write', { filePath: '/etc/hosts', content: 'x' }, '/p')
    expect(assess('background_run', { title: 't', tool: 'write', input: { filePath: '/etc/hosts', content: 'x' } }, '/p')).toEqual(direct)
  })

  it('cancelling and listing never ask', () => {
    expect(assess('background_cancel', { id: 'x' }, '/p')).toBeNull()
    expect(assess('background_list', {}, '/p')).toBeNull()
  })
})
