import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { ChevronDown } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { useAgentsStore } from '~/stores/agents-store'
import { agentView } from '~/lib/agent-view'
import { AgentAvatar, AgentSheet } from '~/components/chat/AgentSheet'
import { getThemeTokens } from '~/lib/theme-tokens'
import { useThemeStore } from '~/stores/theme-store'

/**
 * "Chatting with Geral · Change", one thin line above the input of a new chat. The agent is the
 * base identity of the chat and cannot change after the first message, so this only exists on
 * the new-chat screen (the header shows a badge afterwards). It is not drawn when the desktop
 * does not offer agents.
 */
export function AgentStrip() {
  const { t } = useTranslation()
  const tokens = getThemeTokens(useThemeStore((s) => s.resolved))
  const agents = useAgentsStore((s) => s.agents)
  const supported = useAgentsStore((s) => s.supported)
  const pending = useAgentsStore((s) => s.pending)
  const load = useAgentsStore((s) => s.load)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    void load()
  }, [load])

  if (!supported) return null
  const view = agentView(pending ?? 'general', agents, t) ?? agentView('general', agents, t)!

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={t('agent.strip.changeLabel')}
        style={[s.strip, { borderColor: tokens.border, backgroundColor: tokens.card }]}
      >
        <AgentAvatar view={view} size={24} />
        <Text numberOfLines={1} style={[s.label, { color: tokens.mutedForeground }]}>
          {t('agent.strip.label')}{' '}
          <Text style={{ color: tokens.foreground, fontWeight: '600' }}>{view.name}</Text>
        </Text>
        <View style={[s.change, { backgroundColor: tokens.muted }]}>
          <Text style={[s.changeText, { color: tokens.foreground }]}>{t('agent.strip.change')}</Text>
          <ChevronDown size={14} color={tokens.foreground} />
        </View>
      </Pressable>
      <AgentSheet open={open} onClose={() => setOpen(false)} />
    </>
  )
}

const s = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    marginHorizontal: 12,
    marginBottom: 8,
    paddingLeft: 10,
    paddingRight: 6,
    borderRadius: 14,
    borderWidth: 1,
  },
  label: { flex: 1, fontSize: 13 },
  change: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 36, paddingHorizontal: 12, borderRadius: 999 },
  changeText: { fontSize: 13, fontWeight: '500' },
})

/**
 * The agent of a chat that already started, in the header. Not a button: the agent cannot change
 * after the first message (a new chat is how to use another one). Nothing for a general chat, or
 * for one whose agent has since been deleted, because it runs the general setup again.
 */
export function AgentBadge({ profile }: { profile?: string }) {
  const { t } = useTranslation()
  const tokens = getThemeTokens(useThemeStore((s) => s.resolved))
  const agents = useAgentsStore((s) => s.agents)
  const load = useAgentsStore((s) => s.load)

  useEffect(() => {
    if (profile) void load()
  }, [profile, load])

  if (!profile) return null
  const view = agentView(profile, agents, t)
  if (!view) return null
  return (
    <View
      accessible
      accessibilityLabel={t('agent.badge', { name: view.name })}
      style={[b.badge, { borderColor: tokens.border, backgroundColor: tokens.card }]}
    >
      <AgentAvatar view={view} size={22} />
      <Text numberOfLines={1} style={[b.name, { color: tokens.foreground }]}>{view.name}</Text>
    </View>
  )
}

const b = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, maxWidth: 124, paddingLeft: 4, paddingRight: 10, borderRadius: 999, borderWidth: 1 },
  name: { flexShrink: 1, fontSize: 12.5, fontWeight: '500' },
})
