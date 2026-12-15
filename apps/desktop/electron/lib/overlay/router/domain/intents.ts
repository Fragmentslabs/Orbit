/** Labels of the fine-tuned classifier, in the order of its output logits (config.json `id2label`). */
export const MODEL_INTENTS = [
  'open_application',
  'open_url',
  'control_media',
  'system_volume',
  'calculate',
  'translate',
  'read_selection',
  'computer_use_click',
  'web_search',
  'ask_question',
  'complex_agent_task',
  'unknown',
] as const

export type Intent = (typeof MODEL_INTENTS)[number]

/**
 * The only intents this integration may act on. Every other label, even a confident one, goes to the
 * chat. Growing this list is a product decision, not a model decision.
 */
export const ACTIONABLE_INTENTS = ['open_application', 'system_volume', 'open_url', 'control_media'] as const
export type ActionableIntent = (typeof ACTIONABLE_INTENTS)[number]

export function isActionable(intent: Intent): intent is ActionableIntent {
  return (ACTIONABLE_INTENTS as readonly string[]).includes(intent)
}
