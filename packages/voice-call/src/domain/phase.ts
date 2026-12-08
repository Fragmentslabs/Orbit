/**
 * Where a call is, from the person's point of view.
 *
 *   idle       created, not started
 *   listening  the line is open and nobody is talking
 *   hearing    the person is talking (or has just paused and the turn is still open)
 *   thinking   the turn was committed; the agent has not started to speak yet
 *   speaking   the agent's voice is playing
 *   ended      hung up or failed; the session cannot be reused
 */
export type CallPhase = 'idle' | 'listening' | 'hearing' | 'thinking' | 'speaking' | 'ended'
