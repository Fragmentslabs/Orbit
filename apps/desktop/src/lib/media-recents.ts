import { mediaRecency, type MediaEntry } from "@shared/media"
import { groupMediaByRoot } from "@/src/lib/media-groups"

/** Does the piece belong to the conversation — made in it, or linked to it (a fork)? */
function belongsTo(entry: MediaEntry, sessionId: string | undefined): boolean {
  if (!sessionId) return false
  return entry.sessionId === sessionId || !!entry.linkedSessionIds?.includes(sessionId)
}

/**
 * The pieces the "Recent" shelf shows.
 *
 * - Ranked by the last time the piece CHANGED (`updatedAt`), not by when it was born: a canvas
 *   the agent reworked a minute ago is more recent than a photo generated yesterday.
 * - One tile per original piece; its versions stay behind it and count toward its recency.
 * - What the OPEN conversation made or modified comes first — the shelf answers "what was I just
 *   working on" before anything else — then the rest of the mode, newest first.
 */
export function pickRecents(
  entries: MediaEntry[],
  opts: { modeSessionIds: ReadonlySet<string>; currentSessionId?: string; limit: number },
): MediaEntry[] {
  const { modeSessionIds, currentSessionId, limit } = opts
  const scoped = entries.filter(
    (entry) => !entry.sessionId || modeSessionIds.has(entry.sessionId) || belongsTo(entry, currentSessionId),
  )
  const { covers, versions } = groupMediaByRoot(scoped, scoped)
  const ranked = covers.map((cover) => {
    const members = versions.get(cover.id) ?? [cover]
    return {
      cover,
      recency: Math.max(...members.map(mediaRecency)),
      current: members.some((m) => belongsTo(m, currentSessionId)),
    }
  })
  ranked.sort((a, b) => Number(b.current) - Number(a.current) || b.recency - a.recency)
  return ranked.slice(0, limit).map((r) => r.cover)
}
