import { beforeEach, describe, expect, it } from "vitest"
import type { BackgroundTaskInfo } from "@shared/chat"
import { useBackgroundStore } from "./background-store"

const task = (id: string, extra: Partial<BackgroundTaskInfo> = {}): BackgroundTaskInfo => ({
  id,
  sessionId: "s1",
  title: `Task ${id}`,
  kind: "shell",
  label: "sleep 1",
  state: "running",
  startedAt: 1,
  ...extra,
})

describe("background store", () => {
  beforeEach(() => useBackgroundStore.setState({ tasks: {} }))

  it("replaces the list of a conversation and leaves the others alone", () => {
    const { apply } = useBackgroundStore.getState()
    apply("s1", [task("a"), task("b")])
    apply("s2", [task("c", { sessionId: "s2" })])
    apply("s1", [task("a", { state: "done" })])
    const { tasks } = useBackgroundStore.getState()
    expect(tasks.s1.map((t) => t.state)).toEqual(["done"])
    expect(tasks.s2).toHaveLength(1)
  })

  it("does not create an entry for an empty list of a conversation it never heard of", () => {
    useBackgroundStore.getState().apply("s9", [])
    expect(useBackgroundStore.getState().tasks.s9).toBeUndefined()
  })

  it("empties a conversation when its last task goes away", () => {
    const { apply } = useBackgroundStore.getState()
    apply("s1", [task("a")])
    apply("s1", [])
    expect(useBackgroundStore.getState().tasks.s1).toEqual([])
  })
})
