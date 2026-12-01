import { useState } from 'react'
import { Modal, View, Text, TextInput, Pressable, ScrollView, StyleSheet, Alert, Switch } from 'react-native'
import { Save, Trash2, X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { AGENT_FEATURES, AGENT_ICONS, AGENT_LIMITS, type AgentFeature, type AgentIcon, type CompanionAgent } from '@orbit/shared'
import { useAgentsStore } from '~/stores/agents-store'
import { useConfirm } from '~/components/ui/confirm-dialog'
import { agentIconComponent } from '~/lib/agent-view'
import { getThemeTokens } from '~/lib/theme-tokens'
import { useThemeStore } from '~/stores/theme-store'
import { tint } from '~/components/list/parts'

const NO_FEATURES: Record<AgentFeature, boolean> = { vision: false, subagents: false, orchestra: false, loop: false, memories: false }

/**
 * Creates or edits an agent of the person. The desktop validates what is saved. The form only
 * exists while the modal is open, so it starts again from the agent each time.
 */
export function AgentFormModal({ visible, onClose, edit }: { visible: boolean; onClose: () => void; edit?: CompanionAgent }) {
  if (!visible) return null
  return <AgentForm onClose={onClose} edit={edit} />
}

function AgentForm({ onClose, edit }: { onClose: () => void; edit?: CompanionAgent }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const tokens = getThemeTokens(useThemeStore((s) => s.resolved))
  const save = useAgentsStore((s) => s.save)
  const remove = useAgentsStore((s) => s.remove)

  const [name, setName] = useState(edit?.name ?? '')
  const [icon, setIcon] = useState<AgentIcon>(edit?.icon ?? 'bot')
  const [whenToUse, setWhenToUse] = useState(edit?.whenToUse ?? '')
  const [prompt, setPrompt] = useState(edit?.prompt ?? '')
  const [features, setFeatures] = useState<Record<AgentFeature, boolean>>(edit?.features ?? NO_FEATURES)
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!name.trim()) return Alert.alert(t('agentForm.nameRequiredTitle'), t('agentForm.nameRequiredBody'))
    setSaving(true)
    try {
      const result = await save(edit?.id, { name: name.trim(), icon, whenToUse: whenToUse.trim(), prompt, features })
      if (result?.ok) return onClose()
      const reason = result && !result.ok ? result.reason : 'unreachable'
      Alert.alert(t('agentForm.errorTitle'), t(`agentForm.error.${reason}`))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!edit) return
    const ok = await confirm({
      title: t('agentForm.deleteTitle'),
      description: t('agentForm.deleteBody', { name: edit.name }),
      confirmLabel: t('agentForm.delete'),
      cancelLabel: t('agentForm.cancel'),
      destructive: true,
    })
    if (!ok) return
    if (await remove(edit.id)) onClose()
    else Alert.alert(t('agentForm.errorTitle'), t('agentForm.error.unreachable'))
  }

  const field = [s.input, { color: tokens.foreground, backgroundColor: tokens.card, borderColor: tokens.border }]
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={s.backdrop}>
        <View style={[s.sheet, { backgroundColor: tokens.background, borderColor: tokens.border }]}>
          <View style={s.header}>
            <Pressable onPress={onClose} style={s.iconBtn} accessibilityLabel={t('agentForm.cancel')}>
              <X size={22} color={tokens.foreground} />
            </Pressable>
            <Text style={[s.title, { color: tokens.foreground }]}>{edit ? t('agentForm.editTitle') : t('agentForm.newTitle')}</Text>
            <Pressable onPress={handleSave} disabled={saving} style={[s.saveBtn, { backgroundColor: tokens.primary, opacity: saving ? 0.6 : 1 }]}>
              <Save size={16} color={tokens.primaryForeground} />
              <Text style={[s.saveText, { color: tokens.primaryForeground }]}>{saving ? t('agentForm.saving') : t('agentForm.save')}</Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
            <View style={s.fld}>
              <Text style={[s.label, { color: tokens.foreground }]}>{t('agentForm.name')}</Text>
              <TextInput value={name} onChangeText={setName} maxLength={AGENT_LIMITS.name} placeholder={t('agentForm.namePlaceholder')} placeholderTextColor={tokens.mutedForeground} style={field} />
            </View>

            <View style={s.fld}>
              <Text style={[s.label, { color: tokens.foreground }]}>{t('agentForm.icon')}</Text>
              <View style={s.icons}>
                {AGENT_ICONS.map((id) => {
                  const Icon = agentIconComponent(id)
                  const on = id === icon
                  return (
                    <Pressable
                      key={id}
                      onPress={() => setIcon(id)}
                      accessibilityRole="button"
                      accessibilityLabel={id}
                      accessibilityState={{ selected: on }}
                      style={[s.iconTile, { borderColor: on ? tokens.primary : tokens.border, backgroundColor: on ? tint(tokens.primary, '1a') : tokens.card }]}
                    >
                      <Icon size={20} color={on ? tokens.primary : tokens.mutedForeground} />
                    </Pressable>
                  )
                })}
              </View>
            </View>

            <View style={s.fld}>
              <Text style={[s.label, { color: tokens.foreground }]}>{t('agentForm.whenToUse')}</Text>
              <TextInput value={whenToUse} onChangeText={setWhenToUse} maxLength={AGENT_LIMITS.whenToUse} multiline textAlignVertical="top" placeholder={t('agentForm.whenToUsePlaceholder')} placeholderTextColor={tokens.mutedForeground} style={[field, { minHeight: 76 }]} />
              <Text style={[s.count, { color: tokens.mutedForeground }]}>{whenToUse.length} / {AGENT_LIMITS.whenToUse}</Text>
            </View>

            <View style={s.fld}>
              <Text style={[s.label, { color: tokens.foreground }]}>{t('agentForm.prompt')}</Text>
              <TextInput value={prompt} onChangeText={setPrompt} maxLength={AGENT_LIMITS.prompt} multiline textAlignVertical="top" placeholder={t('agentForm.promptPlaceholder')} placeholderTextColor={tokens.mutedForeground} style={[field, { minHeight: 140 }]} />
              <Text style={[s.count, { color: tokens.mutedForeground }]}>{prompt.length} / {AGENT_LIMITS.prompt}</Text>
            </View>

            <View style={s.fld}>
              <Text style={[s.label, { color: tokens.foreground }]}>{t('agentForm.features')}</Text>
              <Text style={[s.note, { color: tokens.mutedForeground }]}>{t('agentForm.featuresNote')}</Text>
              <View style={[s.card, { borderColor: tokens.border, backgroundColor: tokens.card }]}>
                {AGENT_FEATURES.map((key, i) => (
                  <View key={key} style={[s.featRow, i > 0 && { borderTopWidth: 1, borderTopColor: tokens.border }]}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[s.featName, { color: tokens.foreground }]}>{t(`agentForm.feature.${key}.name`)}</Text>
                      <Text style={[s.featDesc, { color: tokens.mutedForeground }]}>{t(`agentForm.feature.${key}.description`)}</Text>
                    </View>
                    <Switch value={features[key]} onValueChange={(v) => setFeatures((f) => ({ ...f, [key]: v }))} trackColor={{ true: tokens.primary, false: tokens.muted }} />
                  </View>
                ))}
              </View>
              {edit && edit.pinnedSkills > 0 ? <Text style={[s.note, { color: tokens.mutedForeground }]}>{t('agentForm.pinnedSkills', { count: edit.pinnedSkills })}</Text> : null}
            </View>

            {edit ? (
              <Pressable onPress={handleDelete} style={[s.deleteBtn, { borderColor: tokens.border }]}>
                <Trash2 size={18} color={tokens.destructive} />
                <Text style={[s.deleteText, { color: tokens.destructive }]}>{t('agentForm.delete')}</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  )
}

const s = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: { height: '94%', borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderBottomWidth: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 8 },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  saveBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, paddingHorizontal: 14, borderRadius: 12 },
  saveText: { fontSize: 14, fontWeight: '600' },
  body: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40, gap: 18 },
  fld: { gap: 6 },
  label: { fontSize: 13, fontWeight: '500' },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, minHeight: 48 },
  count: { fontSize: 12, textAlign: 'right' },
  note: { fontSize: 12.5, lineHeight: 18 },
  icons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  iconTile: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  card: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  featRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10, minHeight: 60 },
  featName: { fontSize: 14.5, fontWeight: '500' },
  featDesc: { fontSize: 12.5, marginTop: 1 },
  deleteBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 48, borderRadius: 14, borderWidth: 1 },
  deleteText: { fontSize: 15, fontWeight: '600' },
})
