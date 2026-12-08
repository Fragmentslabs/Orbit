import crypto from 'node:crypto'

/** A short id for a chat or message copied by a fork (21 hex chars, no dashes). */
export function forkId(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 21)
}
