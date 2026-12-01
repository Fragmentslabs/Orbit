import { View, Text, ScrollView, Pressable, StyleSheet, Linking } from 'react-native'
import { useRouter } from 'expo-router'
import Constants from 'expo-constants'
import { ArrowLeft, ChevronRight, Globe, Heart, Star } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { getThemeTokens } from '~/lib/theme-tokens'
import { useThemeStore } from '~/stores/theme-store'
import { SafeScreen } from '~/components/layout/SafeScreen'

const KO_FI_URL = 'https://ko-fi.com/fragmentslabs'
const WEBSITE_URL = 'https://fragmentslabs.com'
const ORBIT_SITE_URL = 'https://orbit.fragmentslabs.com'
const ORBIT_GITHUB_URL = 'https://github.com/Fragmentslabs/Orbit'

/** Mirrors the desktop About panel (same texts and links). The version comes from
 *  the expo config, which the release chore bumps together with the package.json —
 *  the same string the desktop shows through app.getVersion. */
export default function AboutScreen() {
  const { t } = useTranslation()
  const router = useRouter()
  const tokens = getThemeTokens(useThemeStore((s) => s.resolved))
  const version = Constants.expoConfig?.version ?? ''

  const open = (url: string) => {
    Linking.openURL(url).catch(() => {})
  }

  return (
    <SafeScreen>
      {/* Header */}
      <View style={[s.header, { borderBottomColor: tokens.border }]}>
        <Pressable onPress={() => router.back()} style={s.backBtn}>
          <ArrowLeft size={22} color={tokens.foreground} />
        </Pressable>
        <Text style={[s.headerTitle, { color: tokens.foreground }]}>{t('aboutScreen.title')}</Text>
        <View style={{ width: 34 }} />
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
        {version ? (
          <View style={[s.versionPill, { borderColor: tokens.border, backgroundColor: tokens.card }]}>
            <Text style={[s.versionText, { color: tokens.mutedForeground }]}>
              {t('aboutScreen.version', { version })}
            </Text>
          </View>
        ) : null}

        <Text style={[s.intro, { color: tokens.mutedForeground }]}>{t('aboutScreen.intro')}</Text>

        <Pressable onPress={() => open(WEBSITE_URL)} style={s.byRow}>
          <Text style={[s.byText, { color: tokens.mutedForeground }]}>
            {t('aboutScreen.developedBy')} <Text style={{ color: tokens.foreground, textDecorationLine: 'underline' }}>Fragments Labs</Text>
          </Text>
        </Pressable>

        <View style={[s.card, { borderColor: tokens.border, backgroundColor: tokens.card }]}>
          <Pressable onPress={() => open(ORBIT_SITE_URL)} style={s.linkRow}>
            <View style={[s.iconBox, { backgroundColor: tokens.muted }]}>
              <Globe size={16} color={tokens.mutedForeground} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.rowTitle, { color: tokens.foreground }]}>{t('aboutScreen.site')}</Text>
              <Text style={[s.rowDesc, { color: tokens.mutedForeground }]}>orbit.fragmentslabs.com</Text>
            </View>
            <ChevronRight size={16} color={tokens.mutedForeground} />
          </Pressable>
          <View style={[s.divider, { backgroundColor: tokens.border }]} />
          <Pressable onPress={() => open(ORBIT_GITHUB_URL)} style={s.linkRow}>
            <View style={[s.iconBox, { backgroundColor: tokens.muted }]}>
              <Star size={16} color={tokens.mutedForeground} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.rowTitle, { color: tokens.foreground }]}>{t('aboutScreen.github')}</Text>
              <Text style={[s.rowDesc, { color: tokens.mutedForeground }]}>{t('aboutScreen.githubHint')}</Text>
            </View>
            <ChevronRight size={16} color={tokens.mutedForeground} />
          </Pressable>
        </View>

        <Pressable
          onPress={() => open(KO_FI_URL)}
          style={[s.supportCard, { borderColor: tokens.border, backgroundColor: tokens.card }]}
        >
          <View style={[s.iconBox, { backgroundColor: tokens.muted }]}>
            <Heart size={16} color={tokens.mutedForeground} />
          </View>
          <Text style={[s.rowTitle, { flex: 1, color: tokens.foreground }]}>{t('aboutScreen.support')}</Text>
          <ChevronRight size={16} color={tokens.mutedForeground} />
        </Pressable>
      </ScrollView>
    </SafeScreen>
  )
}

const s = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  backBtn: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 16, fontWeight: '600' },

  versionPill: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    marginBottom: 12,
  },
  versionText: { fontSize: 11, fontVariant: ['tabular-nums'] },

  intro: { fontSize: 13, lineHeight: 20 },

  byRow: { marginTop: 10, alignSelf: 'flex-start', paddingVertical: 4 },
  byText: { fontSize: 12 },

  card: { borderWidth: 1, borderRadius: 14, marginTop: 16, overflow: 'hidden' },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 },
  divider: { height: 1 },
  iconBox: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: 13, fontWeight: '500' },
  rowDesc: { fontSize: 11, marginTop: 1 },
  supportCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginTop: 12,
  },
})
