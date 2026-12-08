import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Check } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '~/components/ui/bottom-sheet'
import { useAgentsStore } from '~/stores/agents-store'
import { BUILTIN_AGENTS, agentView, userAgentView, type AgentView } from '~/lib/agent-view'
import { withAlpha, getThemeTokens } from '~/lib/theme-tokens'
import { useThemeStore } from '~/stores/theme-store'
import { tint } from '~/components/list/parts'
import { SelectedRing } from '~/components/ui/selected-ring'

/** The square that carries an agent's icon, tinted with its color. */
export function AgentAvatar({ view, size = 36 }: { view: AgentView; size?: number }) {
  const tokens = getThemeTokens(useThemeStore((s) => s.resolved))
  const color = view.color ?? tokens.mutedForeground
  const Icon = view.icon
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: tint(color, '2e'),
      }}
    >
      <Icon size={Math.round(size * 0.5)} color={color} />
    </View>
  )
}

/**
 * Picks the agent of a NEW chat. The agent is fixed once the chat exists, so the sheet says so
 * and is only opened from the new-chat screen.
 */
export function AgentSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const tokens = getThemeTokens(useThemeStore((s) => s.resolved))
  const agents = useAgentsStore((s) => s.agents)
  const pending = useAgentsStore((s) => s.pending)
  const setPending = useAgentsStore((s) => s.setPending)

  const selected = pending ?? 'general'
  const builtins = BUILTIN_AGENTS.map((id) => agentView(id, agents, t)!)
  const mine = agents.map((a) => userAgentView(a, t))

  const pick = (id: string) => {
    setPending(id === 'general' ? null : id)
    onClose()
  }

  const row = (view: AgentView) => {
    const active = view.id === selected
    return (
      <Pressable
        key={view.id}
        onPress={() => pick(view.id)}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        style={[s.row, active && { backgroundColor: withAlpha(tokens.primary, 0.08) }]}
      >
        <AgentAvatar view={view} />
        <View style={s.text}>
          <Text numberOfLines={1} style={[s.name, { color: tokens.foreground }]}>{view.name}</Text>
          <Text numberOfLines={1} style={[s.desc, { color: tokens.mutedForeground }]}>{view.description}</Text>
        </View>
        {active && <SelectedRing color={tokens.primary} />}
        {active && <Check size={16} color={tokens.primary} />}
      </Pressable>
    )
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      maxHeight="80%"
      title={
        <View style={s.header}>
          <Text style={[s.title, { color: tokens.foreground }]}>{t('agent.sheet.title')}</Text>
          <Text style={[s.subtitle, { color: tokens.mutedForeground }]}>{t('agent.sheet.subtitle')}</Text>
        </View>
      }
    >
      <ScrollView showsVerticalScrollIndicator={false}>
        <Text style={[s.label, { color: tokens.mutedForeground }]}>{t('agent.group.builtin')}</Text>
        {builtins.map(row)}
        <Text style={[s.label, { color: tokens.mutedForeground }]}>{t('agent.group.mine')}</Text>
        {mine.length > 0 ? (
          mine.map(row)
        ) : (
          <Text style={[s.none, { color: tokens.mutedForeground }]}>{t('agent.sheet.noneYet')}</Text>
        )}
      </ScrollView>
    </BottomSheet>
  )
}

const s = StyleSheet.create({
  header: { paddingHorizontal: 4, paddingBottom: 8 },
  title: { fontSize: 17, fontWeight: '600' },
  subtitle: { fontSize: 13, marginTop: 2 },
  label: { fontSize: 12, fontWeight: '600', paddingHorizontal: 4, paddingTop: 12, paddingBottom: 4, letterSpacing: 0.3 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 8, paddingVertical: 8, borderRadius: 12 },
  text: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontWeight: '500' },
  desc: { fontSize: 12.5, marginTop: 1 },
  none: { fontSize: 13, lineHeight: 18, paddingHorizontal: 4, paddingVertical: 8 },
})
