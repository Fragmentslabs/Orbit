import { describe, expect, it } from "vitest"
import { captionText, callDebugEnabled, classicPhase, initialView, reduceEvent, withAttention } from "./view-state"

describe("reduceEvent", () => {
  it("keeps the written sentences and clears them on the next turn", () => {
    expect(captionText("hoje é **8 de dezembro** e `x` [link](http://a.b)")).toBe("hoje é 8 de dezembro e x link")
    let v = reduceEvent(initialView(), { type: "agent-sentence", displayText: "Custa R$ 5,00.", spokenText: "Custa cinco reais." })
    expect(v.sentences).toEqual(["Custa R$ 5,00."])
    v = reduceEvent(v, { type: "turn", text: "e agora?" })
    expect(v.sentences).toEqual([])
    expect(v.heard).toBe("e agora?")
  })

  it("clears the attention notice when the call goes back to listening", () => {
    const waiting = withAttention(initialView(), "permission")
    expect(reduceEvent(waiting, { type: "phase", phase: "thinking" }).attention).toBe("permission")
    expect(reduceEvent(waiting, { type: "phase", phase: "listening" }).attention).toBeNull()
  })

  it("formats the latency for the debug line", () => {
    const v = reduceEvent(initialView(), { type: "latency", totalMs: 910, agentMs: 400 })
    expect(v.latencyLine).toContain("total 910")
    expect(v.latencyLine).toContain("endpointing -")
  })
})

describe("helpers", () => {
  it("maps hearing to listening for the classic UI", () => {
    expect(classicPhase("hearing")).toBe("listening")
    expect(classicPhase("speaking")).toBe("speaking")
  })
  it("reads the debug flag", () => {
    expect(callDebugEnabled({ getItem: () => "1" })).toBe(true)
    expect(callDebugEnabled({ getItem: () => null })).toBe(false)
  })
})
