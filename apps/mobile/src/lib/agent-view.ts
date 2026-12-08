import {
  AppWindow,
  Bot,
  BookOpen,
  Brain,
  Briefcase,
  Clapperboard,
  Code,
  FlaskConical,
  GraduationCap,
  Heart,
  Languages,
  Lightbulb,
  MessageSquare,
  PenTool,
  Rocket,
  Scale,
  Sparkles,
  type LucideIcon,
} from 'lucide-react-native'
import type { TFunction } from 'i18next'
import type { AgentIcon, CompanionAgent } from '@orbit/shared'

/** The agents a new chat can start with besides the ones the person made. */
export const BUILTIN_AGENTS = ['general', 'fragment', 'motion', 'design'] as const
export type BuiltinAgent = (typeof BUILTIN_AGENTS)[number]

/** Icons of the agents the person made — the names come validated from the desktop. */
const AGENT_ICON_COMPONENTS: Record<AgentIcon, LucideIcon> = {
  bot: Bot,
  sparkles: Sparkles,
  brain: Brain,
  'pen-tool': PenTool,
  code: Code,
  'book-open': BookOpen,
  'flask-conical': FlaskConical,
  languages: Languages,
  scale: Scale,
  rocket: Rocket,
  heart: Heart,
  'graduation-cap': GraduationCap,
  briefcase: Briefcase,
  lightbulb: Lightbulb,
}

/** The component of an icon name an agent can wear. */
export const agentIconComponent = (icon: AgentIcon): LucideIcon => AGENT_ICON_COMPONENTS[icon] ?? Bot

const BUILTIN_META: Record<BuiltinAgent, { icon: LucideIcon; color: string | null }> = {
  general: { icon: MessageSquare, color: null },
  fragment: { icon: AppWindow, color: '#14b8a6' },
  motion: { icon: Clapperboard, color: '#f43f5e' },
  design: { icon: PenTool, color: '#8b5cf6' },
}

const USER_COLOR = '#0ea5e9'

/** How an agent looks in the list, the strip and the header badge — already translated. */
export interface AgentView {
  /** The profile id a chat is created with (`general` = none). */
  id: string
  icon: LucideIcon
  name: string
  description: string
  /** `null` = the theme's muted text color. */
  color: string | null
}

const isBuiltin = (id: string): id is BuiltinAgent => (BUILTIN_AGENTS as readonly string[]).includes(id)

export function userAgentView(agent: CompanionAgent, t: TFunction): AgentView {
  return {
    id: agent.id,
    icon: AGENT_ICON_COMPONENTS[agent.icon] ?? Bot,
    name: agent.name,
    description: agent.whenToUse || t('agent.custom.description'),
    color: USER_COLOR,
  }
}

/** The view of an agent id, or null when it points to an agent that no longer exists. */
export function agentView(id: string, agents: CompanionAgent[], t: TFunction): AgentView | null {
  if (isBuiltin(id)) {
    const meta = BUILTIN_META[id]
    return { id, icon: meta.icon, name: t(`agent.${id}.name`), description: t(`agent.${id}.description`), color: meta.color }
  }
  const agent = agents.find((a) => a.id === id)
  return agent ? userAgentView(agent, t) : null
}
