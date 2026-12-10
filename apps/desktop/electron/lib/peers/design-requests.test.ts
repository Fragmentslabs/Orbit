import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls: [string, ...unknown[]][] = []
const record =
  (name: string, result: unknown = undefined) =>
  async (...args: unknown[]) => {
    calls.push([name, ...args])
    return result
  }

vi.mock('../design/design-store', () => ({
  addDesignBoard: record('add'),
  designImageSize: () => ({ width: 40, height: 30 }),
  ensureDesignWatched: record('watch'),
  removeDesignBoard: record('remove'),
  saveDesignAsset: record('asset', 'assets/pic.png'),
  updateDesignBoard: record('update'),
  writeDesignBoard: record('write'),
}))

const { handleDesignRequest, cleanAssetData, cleanBoardPatch, cleanNewBoard } = await import('./design-requests')

beforeEach(() => {
  calls.length = 0
})

describe('the writes a peer asks of a canvas', () => {
  it('watches the canvas first, so the peer hears about the agent as well', async () => {
    await handleDesignRequest({ type: 'design:write-board', id: 'dsg_a1', file: 'home.html', html: '<p>x</p>' })
    expect(calls.map((c) => c[0])).toEqual(['watch', 'write'])
    expect(calls[1]).toEqual(['write', 'dsg_a1', 'home.html', '<p>x</p>'])
  })

  it('accepts an emptied artboard but not a missing or oversized source', async () => {
    await expect(handleDesignRequest({ type: 'design:write-board', id: 'dsg_a1', file: 'a.html', html: '' })).resolves.toBeNull()
    await expect(handleDesignRequest({ type: 'design:write-board', id: 'dsg_a1', file: 'a.html' })).rejects.toThrow('invalid')
    await expect(
      handleDesignRequest({ type: 'design:write-board', id: 'dsg_a1', file: 'a.html', html: 'x'.repeat(1_600_000) }),
    ).rejects.toThrow('invalid')
  })

  it('needs an id and a file, and rejects anything else it does not know', async () => {
    await expect(handleDesignRequest({ type: 'design:remove-board', file: 'a.html' })).rejects.toThrow('invalid')
    await expect(handleDesignRequest({ type: 'design:remove-board', id: 'dsg_a1' })).rejects.toThrow('invalid')
    await expect(handleDesignRequest({ type: 'design:nope', id: 'dsg_a1' })).rejects.toThrow('invalid')
    expect(calls.some((c) => c[0] === 'remove')).toBe(false)
  })

  it('keeps only numbers and a bounded title in a layout patch', () => {
    expect(cleanBoardPatch({ x: 10, y: '5', w: Number.NaN, h: Infinity, title: 'T'.repeat(300), evil: 1 })).toEqual({
      x: 10,
      title: 'T'.repeat(120),
    })
  })

  it('needs the four numbers of a new board', () => {
    expect(cleanNewBoard({ x: 1, y: 2, w: 3, h: 4, free: true })).toEqual({ x: 1, y: 2, w: 3, h: 4, free: true })
    expect(() => cleanNewBoard({ x: 1, y: 2, w: 3 })).toThrow('invalid')
  })

  it('answers a saved picture with its relative address and its size', async () => {
    const data = Buffer.from('not really a png').toString('base64')
    const out = await handleDesignRequest({ type: 'design:save-asset', id: 'dsg_a1', name: 'pic.png', data })
    expect(out).toEqual({ src: 'assets/pic.png', width: 40, height: 30 })
  })

  it('rejects a picture that is not base64 or does not fit one message', () => {
    expect(() => cleanAssetData('')).toThrow('invalid')
    expect(() => cleanAssetData('not base64 !!')).toThrow('invalid')
    expect(() => cleanAssetData(42)).toThrow('invalid')
    expect(() => cleanAssetData('A'.repeat(2_000_000))).toThrow('invalid')
  })
})
