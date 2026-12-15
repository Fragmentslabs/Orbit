import { describe, expect, it, vi } from "vitest"
import { routeThroughRouter, type RouterReply } from "./overlay-router"

function run(reply: RouterReply | Error | unknown) {
  const toChat = vi.fn()
  const show = vi.fn()
  const bridge = {
    route: vi.fn(async () => {
      if (reply instanceof Error) throw reply
      return reply as RouterReply
    }),
  }
  return { toChat, show, bridge, done: routeThroughRouter("abre o figma", toChat, show, bridge) }
}

describe("routeThroughRouter", () => {
  it("shows the result line and does not touch the chat when the router handled it", async () => {
    const { toChat, show, bridge, done } = run({ handled: true, text: "Abri o Figma", ok: true })
    await done
    expect(bridge.route).toHaveBeenCalledWith("abre o figma")
    expect(show).toHaveBeenCalledWith({ text: "Abri o Figma", ok: true })
    expect(toChat).not.toHaveBeenCalled()
  })

  it("reaches the chat untouched when the router abstained or does not know the sentence", async () => {
    const { toChat, show, done } = run({ handled: false })
    await done
    expect(toChat).toHaveBeenCalledTimes(1)
    expect(show).not.toHaveBeenCalled()
  })

  it("reaches the chat when asking the router fails or answers garbage", async () => {
    for (const reply of [new Error("ipc down"), undefined, null, { handled: "yes" }, { handled: true }]) {
      const { toChat, show, done } = run(reply)
      await done
      expect(toChat).toHaveBeenCalledTimes(1)
      expect(show).not.toHaveBeenCalled()
    }
  })
})
