import type { SendMessageInput } from '@shared/chat'
import { getWorkerConfigCache } from '../companion-http'

/** Orchestra conductor configured on the desktop, in the SendMessageInput shape. */
export function conductorFromConfig(): SendMessageInput['orchestratorModel'] {
  const { orchestratorModel, orchestratorReasoning } = getWorkerConfigCache()
  return orchestratorModel ? { ...orchestratorModel, reasoning: orchestratorReasoning ?? undefined } : undefined
}
