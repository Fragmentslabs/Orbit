/**
 * The overlay's local intent router, as the realtime call sees it: the line to speak when the router
 * ran a command by itself, null when the sentence should go to the chat. The module is imported
 * lazily so a call that never turns the router on does not load it.
 */
export async function desktopRouterIntercept(text: string): Promise<string | null> {
  const { overlayRouter } = await import('../../../overlay/router/desktop')
  const answer = await overlayRouter().handle(text)
  return answer.handled ? answer.text : null
}
