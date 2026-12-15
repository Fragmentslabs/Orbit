/**
 * Something that can write text from instructions: today the chat model the person selected,
 * tomorrow anything else. The prompt assistant depends on this and on nothing else, so it is
 * tested with a fake and never learns which provider answered.
 */
export interface PromptWriterPort {
  /** Can it look at pictures? When false the assistant sends text only. */
  readonly vision: boolean
  /** One turn: `system` rules, the `user` text and optional pictures (PNG data URLs). */
  write(input: {
    system: string
    user: string
    images: string[]
    /** How adventurous the wording may be, 0 to 1; the adapter picks its own default. */
    temperature?: number
    signal?: AbortSignal
  }): Promise<string>
}
