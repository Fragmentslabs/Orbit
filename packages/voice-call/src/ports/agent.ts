/** What the agent reports while it works on a turn. */
export type AgentEvent =
  /** More of the answer text. */
  | { readonly type: 'text-delta'; readonly text: string }
  /** The agent moved on to a tool: narration written from here until the tool ends is not spoken. */
  | { readonly type: 'tool-started'; readonly name: string }
  | { readonly type: 'tool-finished'; readonly name: string }
  /** The turn is over. `text` is the whole answer. */
  | { readonly type: 'done'; readonly text: string }

export interface AgentRequest {
  /** What the person said, as a live transcription (it may contain recognition errors). */
  readonly text: string
  readonly language?: string
  /** "system" when nobody spoke: `text` is a note the agent turns into something to say. Default "person". */
  readonly origin?: 'person' | 'system'
  /** Aborts the run. The agent must stop work and end the iterator. */
  readonly signal: AbortSignal
}

/** The thing that answers: the Orbit chat engine, a plain LLM, or a fake. */
export interface AgentPort {
  ask(request: AgentRequest): AsyncIterable<AgentEvent>
  /**
   * The person cut the answer off. `spokenText` is what they actually heard, so the agent can
   * keep its history honest (it must not believe it said more than it did).
   */
  commitSpoken(spokenText: string): Promise<void>
}
