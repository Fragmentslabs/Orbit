import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls: [string, ...unknown[]][] = []
const record =
  (name: string, result: unknown = undefined) =>
  async (...args: unknown[]) => {
    calls.push([name, ...args])
    return result
  }

let registered = true

vi.mock('../design/design-store', () => ({
  addDesignBoard: record('add'),
  getDesign: async () => (registered ? { folder: '/x' } : undefined),
  designImageSize: () => ({ width: 40, height: 30 }),
  ensureDesignWatched: record('watch'),
  removeDesignBoard: record('remove'),
  saveDesignAsset: record('asset', 'assets/pic.png'),
  updateDesignBoard: record('update'),
  writeDesignBoard: record('write'),
}))

vi.mock('./design-presence', () => ({ relayDesignPresence: (p: unknown) => void calls.push(['presence', p]) }))

const { handleDesignRequest, cleanAssetData, cleanBoardPatch, cleanNewBoard, cleanPresence } = await import('./design-requests')

beforeEach(() => {
  calls.length = 0
  registered = true
})

describe('the writes a peer asks of a canvas', () => {
  it('watches the canvas first, so the peer hears about the agent as well', async () => {
    await handleDesignRequest({ type: 'design:write-board', id: 'dsg_a1', file: 'home.html', html: '<p>x</p>' })
    expect(calls.map((c) => c[0])).toEqual(['watch', 'write'])
    expect(calls[1]).toEqual(['write', 'dsg_a1', 'home.html', '<p>x</p>', undefined])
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

describe('the version a write is based on', () => {
  it('passes the version the editor last read to the store, which refuses a stale one', async () => {
    await handleDesignRequest({ type: 'design:write-board', id: 'dsg_a1', file: 'home.html', html: '<p>x</p>', baseHash: 'a'.repeat(40) })
    expect(calls.find((c) => c[0] === 'write')).toEqual(['write', 'dsg_a1', 'home.html', '<p>x</p>', 'a'.repeat(40)])
  })

  it('writes without a version for an editor that has read nothing, and ignores an absurd one', async () => {
    await handleDesignRequest({ type: 'design:write-board', id: 'dsg_a1', file: 'home.html', html: 'x' })
    expect(calls.find((c) => c[0] === 'write')![4]).toBeUndefined()
    calls.length = 0
    await handleDesignRequest({ type: 'design:write-board', id: 'dsg_a1', file: 'home.html', html: 'x', baseHash: 'z'.repeat(500) })
    expect(calls.find((c) => c[0] === 'write')![4]).toBeUndefined()
  })
})

describe('who else is on the canvas', () => {
  it('relays a presence for a canvas it owns, to its windows and the other desktops', async () => {
    await handleDesignRequest({ type: 'design:presence', id: 'dsg_a1', from: 'peer-mac', name: 'MacBook', files: ['a.html', 'b.html'] })
    expect(calls.find((c) => c[0] === 'presence')![1]).toEqual({ id: 'dsg_a1', from: 'peer-mac', name: 'MacBook', files: ['a.html', 'b.html'] })
  })

  it('knows no canvas it did not register', async () => {
    registered = false
    await expect(handleDesignRequest({ type: 'design:presence', id: 'dsg_zz', from: 'p', name: 'Mac', files: ['a.html'] })).rejects.toThrow('not_found')
    expect(calls.some((c) => c[0] === 'presence')).toBe(false)
  })

  it('cleans the name and the list a peer sends', () => {
    const clean = cleanPresence({
      type: 'design:presence',
      id: 'dsg_a1',
      from: 'p',
      name: '  Mac\u0007Book\n  ',
      files: ['ok.html', 3, '', 'x'.repeat(600), ...Array.from({ length: 80 }, (_, i) => `f${i}.html`)],
    })
    expect(clean.name).toBe('MacBook')
    expect(clean.files).toHaveLength(50)
    expect(clean.files[0]).toBe('ok.html')
    expect(clean.files).not.toContain('')
    expect(() => cleanPresence({ type: 'design:presence', id: 'dsg_a1', from: 'p', name: '\u0007\u0001', files: [] })).toThrow('invalid')
    expect(() => cleanPresence({ type: 'design:presence', id: 'dsg_a1', name: 'Mac', files: [] })).toThrow('invalid')
  })

  it('treats an empty list as the machine leaving the canvas', () => {
    expect(cleanPresence({ type: 'design:presence', id: 'dsg_a1', from: 'p', name: 'Mac', files: [] }).files).toEqual([])
  })
})
