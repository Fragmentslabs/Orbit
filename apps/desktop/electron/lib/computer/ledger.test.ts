import { describe, expect, it } from 'vitest'
import { createLedger, deliveryOf, ledgerLine, type LedgerEntry } from './ledger'
import type { BridgeAction } from './types'

const entry = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  at: 1,
  action: 'left_click',
  app: 'TextEdit',
  channel: 'accessibility',
  pointerMoved: false,
  focusMoved: false,
  verified: null,
  ms: 12,
  attempt: 1,
  ...over,
})

describe('deliveryOf', () => {
  it('accessibility only: nothing of the user is touched', () => {
    const ops: BridgeAction[] = [{ op: 'element', pid: 1, window: { frame: [0, 0, 1, 1], title: null }, path: [], kind: 'press' }]
    expect(deliveryOf(ops)).toEqual({ channel: 'accessibility', pointerMoved: false, focusMoved: false })
  })
  it('keyboard by pid does not move pointer or focus; the global one may change focus', () => {
    expect(deliveryOf([{ op: 'keys', pid: 1, text: 'a', mode: 'pid' }])).toEqual({ channel: 'keyboard', pointerMoved: false, focusMoved: false })
    expect(deliveryOf([{ op: 'keys', pid: 1, text: 'a', mode: 'global' }])).toMatchObject({ channel: 'keyboard-hid', pointerMoved: false, focusMoved: true })
  })
  it('the most intrusive channel wins when an action fell back (AX failed, then HID)', () => {
    const ops: BridgeAction[] = [
      { op: 'element', pid: 1, window: { frame: [0, 0, 1, 1], title: null }, path: [], kind: 'press' },
      { op: 'mouse', pid: 1, windowId: 2, x: 1, y: 1, kind: 'click', mode: 'global' },
    ]
    expect(deliveryOf(ops)).toEqual({ channel: 'hid-pointer', pointerMoved: true, focusMoved: true })
  })
  it('a window message moves nothing of the user', () => {
    expect(deliveryOf([{ op: 'mouse', pid: 1, windowId: 2, x: 1, y: 1, kind: 'click', mode: 'pid' }])).toEqual({ channel: 'window-message', pointerMoved: false, focusMoved: false })
  })
  it('no operation, no delivery', () => {
    expect(deliveryOf([])).toEqual({ channel: 'none', pointerMoved: false, focusMoved: false })
  })
})

describe('ledger', () => {
  it('keeps only the last N entries of a session', () => {
    const l = createLedger(3)
    for (let i = 0; i < 10; i++) l.add('s', entry({ at: i }))
    expect(l.entries('s').map((e) => e.at)).toEqual([7, 8, 9])
  })
  it('bounds the number of sessions, dropping the least recently used', () => {
    const l = createLedger(5, 2)
    l.add('a', entry())
    l.add('b', entry())
    l.add('a', entry())
    l.add('c', entry())
    expect(l.entries('b')).toHaveLength(0)
    expect(l.entries('a')).toHaveLength(2)
    expect(l.size()).toBe(3)
  })
  it('counts pointer moves and forgets a session', () => {
    const l = createLedger()
    l.add('s', entry({ pointerMoved: true }))
    l.add('s', entry())
    expect(l.pointerMoves('s')).toBe(1)
    l.clear('s')
    expect(l.entries('s')).toEqual([])
  })
  it('holds no screen content: only the declared fields', () => {
    expect(Object.keys(entry()).sort()).toEqual(['action', 'app', 'at', 'attempt', 'channel', 'focusMoved', 'ms', 'pointerMoved', 'verified'])
  })
})

describe('ledgerLine', () => {
  it('is one short line', () => {
    expect(ledgerLine(entry({ verified: true }))).toBe('delivery: accessibility · cursor and focus untouched · verified · 12 ms')
    expect(ledgerLine(entry({ channel: 'hid-pointer', pointerMoved: true, focusMoved: true, verified: false, attempt: 3 }))).toBe(
      'delivery: HID pointer · moved the cursor · NOT verified · 12 ms · attempt 3',
    )
  })
})
