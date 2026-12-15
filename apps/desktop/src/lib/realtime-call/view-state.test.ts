import { describe, expect, it } from "vitest"
import { captionText, callDebugEnabled, classicPhase, initialView, reduceEvent, sentenceIndexAt, withAttention } from "./view-state"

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

  it("drops the previous answer's sentences when a new answer starts thinking", () => {
    let v = reduceEvent(initialView(), { type: "agent-sentence", displayText: "Primeira.", spokenText: "Primeira." })
    v = reduceEvent(v, { type: "phase", phase: "speaking" })
    expect(v.sentences).toEqual(["Primeira."])
    v = reduceEvent(v, { type: "phase", phase: "listening" })
    v = reduceEvent(v, { type: "phase", phase: "thinking" })
    expect(v.sentences).toEqual([])
  })

  it("keeps the held rest of the last answer until it is read or a new turn starts", () => {
    let v = reduceEvent(initialView(), { type: "held", text: "o resto da resposta" })
    expect(v.held).toBe("o resto da resposta")
    v = reduceEvent(v, { type: "held", text: "" })
    expect(v.held).toBe("")
    v = reduceEvent(reduceEvent(v, { type: "held", text: "de novo" }), { type: "turn", text: "continua" })
    expect(v.held).toBe("")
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

describe("sentenceIndexAt", () => {
  const lines = ["Primeira frase aqui.", "Segunda frase aqui.", "Terceira frase aqui."]
  it("starts on the first sentence and follows the exact lengths", () => {
    const durations = [2000, 3000, 1000]
    expect(sentenceIndexAt(lines, durations, 0)).toEqual({ index: 0, progress: 0 })
    expect(sentenceIndexAt(lines, durations, 1000)).toEqual({ index: 0, progress: 0.5 })
    expect(sentenceIndexAt(lines, durations, 2000).index).toBe(1)
    expect(sentenceIndexAt(lines, durations, 5200).index).toBe(2)
    expect(sentenceIndexAt(lines, durations, 99999)).toEqual({ index: 2, progress: 1 })
  })
  it("estimates the sentences whose voice is not ready, at the rate of the ones that are", () => {
    expect(sentenceIndexAt(lines, [2000, undefined, undefined], 2100).index).toBe(1)
    expect(sentenceIndexAt([], [], 10).index).toBe(0)
  })
  it("pairs a sentence's length with the right sentence", () => {
    let v = reduceEvent(initialView(), { type: "agent-sentence", displayText: "Oi.", spokenText: "Oi." })
    v = reduceEvent(v, { type: "agent-sentence", displayText: "Tudo bem?", spokenText: "Tudo bem?" })
    v = reduceEvent(v, { type: "agent-sentence-audio", displayText: "Tudo bem?", durationMs: 900 })
    expect(v.durations).toEqual([undefined, 900])
  })
})
