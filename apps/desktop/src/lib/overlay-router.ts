/**
 * Renderer side of the overlay's local router: ask first, fall back to the chat on anything but a
 * clear "handled". Kept free of React and Electron so the contract is unit tested.
 */

export type RouterReply = { handled: false } | { handled: true; text: string; ok: boolean }

export interface RouterBridge {
  route(text: string): Promise<RouterReply>
}

/**
 * Runs `text` through the router. When it handled the sentence, `show` gets the result line and the chat
 * is NOT called; in every other case (not handled, an error, a malformed reply) `toChat` runs once,
 * with the original text untouched.
 */
export async function routeThroughRouter(
  text: string,
  toChat: () => void,
  show: (line: { text: string; ok: boolean }) => void,
  bridge: RouterBridge,
): Promise<void> {
  let reply: RouterReply
  try {
    reply = await bridge.route(text)
  } catch {
    toChat()
    return
  }
  if (reply && reply.handled === true && typeof reply.text === "string") {
    show({ text: reply.text, ok: reply.ok === true })
    return
  }
  toChat()
}
