/**
 * Which conversation the overlay (⇧⌘Space) talks in.
 *
 * It used to be ONE chat forever: every opening carried the whole history of every earlier one,
 * which made turns slower and dearer and let an old screen leak into a new question. Now the thread
 * only goes on while it is fresh — the "and now translate this" that follows a minute later keeps its
 * context — and a long pause starts a new conversation.
 */

/** How long after its last activity the overlay's conversation is still "the same thread". */
export const OVERLAY_THREAD_TTL_MS = 12 * 60_000

/** Does the overlay go on in this conversation (last touched at `updatedAt`), or start a new one? */
export function overlayThreadIsFresh(updatedAt: number, now: number, ttlMs: number = OVERLAY_THREAD_TTL_MS): boolean {
  if (!Number.isFinite(updatedAt)) return false
  // A clock that went back is not a reason to drop the thread; a pause longer than the TTL is.
  return now - updatedAt <= ttlMs
}

/**
 * Overlay conversations to delete when a new thread starts: every stale one (past the TTL) except
 * what the person kept (pinned) or what is still working. The one being continued is never listed.
 */
export function planOverlayCleanup(
  sessions: ReadonlyArray<{ id: string; overlay?: true; pinned: boolean; updatedAt: number; parentId?: string }>,
  now: number,
  running: ReadonlySet<string>,
  keepId?: string,
  ttlMs: number = OVERLAY_THREAD_TTL_MS,
): string[] {
  return sessions
    .filter(
      (s) =>
        s.overlay === true &&
        !s.parentId &&
        s.id !== keepId &&
        !s.pinned &&
        !running.has(s.id) &&
        !overlayThreadIsFresh(s.updatedAt, now, ttlMs),
    )
    .map((s) => s.id)
}
