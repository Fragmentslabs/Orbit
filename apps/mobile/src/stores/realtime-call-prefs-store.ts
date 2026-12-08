import { create } from 'zustand'
import { Storage } from '~/lib/storage'

const STORAGE_KEY = 'orbit_realtime_call_prefs'

interface RealtimeCallPrefs {
  /** Use the streaming call (audio both ways over the socket) when the desktop supports it. Off by default. */
  enabled: boolean
  setEnabled: (enabled: boolean) => Promise<void>
  loadPrefs: () => Promise<void>
}

export const useRealtimeCallPrefs = create<RealtimeCallPrefs>((set) => ({
  enabled: false,
  setEnabled: async (enabled) => {
    set({ enabled })
    await Storage.setItem(STORAGE_KEY, JSON.stringify({ enabled }))
  },
  loadPrefs: async () => {
    try {
      const raw = await Storage.getItem(STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as { enabled?: unknown }
      if (typeof parsed.enabled === 'boolean') set({ enabled: parsed.enabled })
    } catch {
      // Corrupted or missing: keeps the default (off).
    }
  },
}))
