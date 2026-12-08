/** What the person said between two silences that the call decided to treat as one request. */
export interface UserTurn {
  readonly id: string
  readonly text: string
  /** Call-clock time of the first speech of the turn. */
  readonly startedAtMs: number
  /** Call-clock time the turn was committed to the agent. */
  readonly endedAtMs: number
  /** How many separate speech segments were merged into this turn (1 = no merge). */
  readonly fragments: number
}
