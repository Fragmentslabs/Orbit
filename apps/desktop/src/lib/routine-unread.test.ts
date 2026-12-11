import { describe, expect, it } from "vitest"
import type { Routine, RoutineRun } from "@shared/routines"
import { routineChatSessionId } from "@shared/routines"
import { routineUnread, unreadByRoutine } from "./routine-unread"

function run(routineId: string, sessionId: string, status: RoutineRun["status"] = "ok"): RoutineRun {
  return { routineId, sessionId, status, startedAt: 0 } as RoutineRun
}

describe("routineUnread", () => {
  it("is zero when nothing was left unread", () => {
    expect(routineUnread("r1", [run("r1", "s1")], {})).toBe(0)
    expect(routineUnread("r1", [run("r1", "s1")], { s1: 0 })).toBe(0)
  })

  it("counts the executions with news, not the messages inside them", () => {
    const runs = [run("r1", "s1"), run("r1", "s2"), run("r1", "s3")]
    expect(routineUnread("r1", runs, { s1: 4, s2: 1 })).toBe(2)
  })

  it("ignores the executions of other routines", () => {
    expect(routineUnread("r1", [run("r2", "s1")], { s1: 1 })).toBe(0)
  })

  it("does not count an execution that is still running", () => {
    expect(routineUnread("r1", [run("r1", "s1", "running")], { s1: 2 })).toBe(0)
  })

  it("falls back to the routine's own chat when no execution explains the news", () => {
    expect(routineUnread("r1", [], { [routineChatSessionId("r1")]: 1 })).toBe(1)
    // …but never adds to the executions already counted.
    expect(routineUnread("r1", [run("r1", "s1")], { s1: 1, [routineChatSessionId("r1")]: 3 })).toBe(1)
  })
})

describe("unreadByRoutine", () => {
  it("lists only the routines with something new", () => {
    const routines = [{ id: "r1" }, { id: "r2" }] as Routine[]
    expect(unreadByRoutine(routines, [run("r1", "s1"), run("r2", "s2")], { s2: 1 })).toEqual({ r2: 1 })
  })
})
