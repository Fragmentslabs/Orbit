/** Usage analytics. */

import type { AnalyticsRange, UsageSummaryRequest } from '../analytics'

export interface GetAnalyticsRequest {
  type: 'analytics:summary'
  /** Presets or a custom interval (type: 'custom', from/to in ms). */
  range?: AnalyticsRange
  /** Desktops only: restrict the usage to one workspace mode. */
  mode?: 'chat' | 'code'
  /**
   * The detailed summary (previous period, last year, the list of sessions) — what the phone's
   * usage screen shows next to the compact numbers. Desktops always get it.
   */
  detailed?: boolean
}

/** Desktops only: "what was done" of a project/day, written by the aux model on THIS machine. */
export interface SummarizeAnalyticsRequest {
  type: 'analytics:summarize'
  input: UsageSummaryRequest
}
