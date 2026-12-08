import { getRunningSessionIds } from '../chat-engine'
import { getLoopRunningSessionIds } from '../loop-engine'
import { getOrchestrationRunningSessionIds } from '../orchestrator'

/** Sessions with something running in the main process: chat, loop (between
 *  iterations too) and orchestra. */
export function runningSessionIds(): Set<string> {
  return new Set([
    ...getRunningSessionIds(),
    ...getLoopRunningSessionIds(),
    ...getOrchestrationRunningSessionIds(),
  ])
}
