import type { BridgeAction } from './types'

/**
 * Delivery ledger: for each action, HOW it reached the app (accessibility, window
 * message, keyboard, real HID), whether it moved the user's pointer or focus, whether it
 * was verified and how long it took. It exists so that "did it intrude on the user?" and
 * "was it delivered the quiet way?" are answered from data, not guessed. It is small,
 * bounded, in memory only, and never holds screen content (no labels, no text typed).
 */

export type DeliveryChannel =
  /** AX action, AX hit-test, AX scroll bar or AX value/selection: no input event at all */
  | 'accessibility'
  /** Keyboard events addressed to the app's pid: the cursor and the frontmost app stay put */
  | 'keyboard'
  /** Mouse/wheel through a window message (Windows directed mode): the cursor stays put */
  | 'window-message'
  /** Keyboard through the global HID tap: goes to whatever is frontmost */
  | 'keyboard-hid'
  /** The real pointer: it moves the user's cursor */
  | 'hid-pointer'
  /** Bringing the app to the front */
  | 'app-activate'
  | 'none'

export interface Delivery {
  channel: DeliveryChannel
  /** The user's real cursor was moved */
  pointerMoved: boolean
  /** The frontmost app / real focus may have changed (activation or any global event) */
  focusMoved: boolean
}

export const NO_DELIVERY: Delivery = { channel: 'none', pointerMoved: false, focusMoved: false }

/** Order of intrusiveness: the most intrusive channel used by an action is the one reported. */
const RANK: Record<DeliveryChannel, number> = {
  none: 0,
  accessibility: 1,
  keyboard: 2,
  'window-message': 3,
  'app-activate': 4,
  'keyboard-hid': 5,
  'hid-pointer': 6,
}

/** What the bridge operations of ONE action amount to. Pure: derived from what was actually sent. */
export function deliveryOf(ops: readonly BridgeAction[]): Delivery {
  let channel: DeliveryChannel = 'none'
  let pointerMoved = false
  let focusMoved = false
  const use = (c: DeliveryChannel) => {
    if (RANK[c] > RANK[channel]) channel = c
  }
  for (const op of ops) {
    switch (op.op) {
      case 'mouse':
      case 'drag':
      case 'scroll':
        if (op.mode === 'global') {
          use('hid-pointer')
          pointerMoved = true
          focusMoved = true
        } else use('window-message')
        break
      case 'keys':
        if (op.mode === 'global') {
          use('keyboard-hid')
          focusMoved = true
        } else use('keyboard')
        break
      case 'activate':
        use('app-activate')
        focusMoved = true
        break
      default:
        use('accessibility')
    }
  }
  return { channel, pointerMoved, focusMoved }
}

export interface LedgerEntry extends Delivery {
  at: number
  action: string
  app: string
  /** true/false after an `expect`, null when nothing was declared to verify against */
  verified: boolean | null
  /** Wall time of the action, including the verification wait */
  ms: number
  /** 1 for the first try, 2+ for retries of the same request */
  attempt: number
}

export const LEDGER_PER_SESSION = 40
export const LEDGER_MAX_SESSIONS = 8

export function createLedger(perSession = LEDGER_PER_SESSION, maxSessions = LEDGER_MAX_SESSIONS) {
  const bySession = new Map<string, LedgerEntry[]>()
  return {
    add(sessionId: string, entry: LedgerEntry): void {
      const list = bySession.get(sessionId) ?? []
      list.push(entry)
      if (list.length > perSession) list.splice(0, list.length - perSession)
      // Re-insert so the Map's order is "least recently used first".
      bySession.delete(sessionId)
      bySession.set(sessionId, list)
      while (bySession.size > maxSessions) bySession.delete(bySession.keys().next().value as string)
    },
    entries(sessionId: string): readonly LedgerEntry[] {
      return bySession.get(sessionId) ?? []
    },
    /** How many times the user's real pointer was moved in this session */
    pointerMoves(sessionId: string): number {
      return (bySession.get(sessionId) ?? []).filter((e) => e.pointerMoved).length
    },
    clear(sessionId: string): void {
      bySession.delete(sessionId)
    },
    size(): number {
      return [...bySession.values()].reduce((n, l) => n + l.length, 0)
    },
  }
}

export type Ledger = ReturnType<typeof createLedger>

/** The ledger of the process. Memory only: it dies with the app. */
export const computerLedger = createLedger()

const CHANNEL_TEXT: Record<DeliveryChannel, string> = {
  accessibility: 'accessibility',
  keyboard: 'keyboard by pid',
  'window-message': 'window message',
  'keyboard-hid': 'HID keyboard',
  'hid-pointer': 'HID pointer',
  'app-activate': 'app activation',
  none: 'no input',
}

/** The short line the tool result carries, and the log. */
export function ledgerLine(e: LedgerEntry): string {
  const touched = e.pointerMoved ? 'moved the cursor' : e.focusMoved ? 'may have changed focus' : 'cursor and focus untouched'
  const verified = e.verified === null ? 'not verified' : e.verified ? 'verified' : 'NOT verified'
  return `delivery: ${CHANNEL_TEXT[e.channel]} · ${touched} · ${verified} · ${e.ms} ms${e.attempt > 1 ? ` · attempt ${e.attempt}` : ''}`
}
