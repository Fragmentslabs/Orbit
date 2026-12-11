import type { Routine, RoutineRun } from "@shared/routines"
import { routineChatSessionId } from "@shared/routines"

/**
 * How many results of each routine nobody has read yet.
 *
 * The truth is the chats' own unread counts (the same ones that mark a conversation in the
 * sidebar): every execution lives in a session of its own, and opening the routine zeroes them
 * all. So the number is the executions with news, not the messages inside them — and one still
 * running does not count, since its spinner already says so and it would flicker on every token.
 */
export function routineUnread(
  routineId: string,
  runs: readonly RoutineRun[],
  unreadCounts: Readonly<Record<string, number>>,
): number {
  let executions = 0
  for (const run of runs) {
    if (run.routineId !== routineId || run.status === "running") continue
    if ((unreadCounts[run.sessionId] ?? 0) > 0) executions++
  }
  // The routine's own chat can hold news that no execution explains (an answer of its own).
  const chat = (unreadCounts[routineChatSessionId(routineId)] ?? 0) > 0 ? 1 : 0
  return Math.max(executions, chat)
}

/** Unread results per routine id; routines with nothing new are left out. */
export function unreadByRoutine(
  routines: readonly Routine[],
  runs: readonly RoutineRun[],
  unreadCounts: Readonly<Record<string, number>>,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const routine of routines) {
    const count = routineUnread(routine.id, runs, unreadCounts)
    if (count > 0) out[routine.id] = count
  }
  return out
}
