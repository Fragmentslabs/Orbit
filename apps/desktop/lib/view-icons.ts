import { AppWindow, BarChart3, BrainCircuit, CalendarClock, FlaskConical, Layers, Puzzle, type LucideIcon } from "lucide-react"
import type { WorkspaceView } from "./workspace-context"

/**
 * The icon of each page of the app, in one place: the sidebar buttons and the standard header
 * (which shows it beside the page title) read the same map, so they cannot drift apart.
 * The chat has none: its header carries the conversation, not a page.
 */
export const VIEW_ICONS: Partial<Record<WorkspaceView, LucideIcon>> = {
  fragments: AppWindow,
  lab: FlaskConical,
  routines: CalendarClock,
  pipeline: Layers,
  memories: BrainCircuit,
  tools: Puzzle,
  analytics: BarChart3,
}
