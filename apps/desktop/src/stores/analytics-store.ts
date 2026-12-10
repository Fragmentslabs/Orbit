import { create } from "zustand"
import { analyticsApi } from "@/src/lib/ipc"
import { getActivePeer } from "@/src/lib/env-source"
import type { AnalyticsSummary, AnalyticsRange } from "@shared/analytics"
import type { ViewScope } from "@/src/stores/view-scope-store"

interface AnalyticsState {
  data: AnalyticsSummary | null
  range: AnalyticsRange
  /** Chat conversations, code conversations or both. */
  scope: ViewScope
  loading: boolean
  setRange: (range: AnalyticsRange) => void
  setScope: (scope: ViewScope) => void
  load: () => Promise<void>
  /** The environment changed: the numbers belong to another machine; read them again if the page was ever opened. */
  reset: () => void
}

export const useAnalyticsStore = create<AnalyticsState>((set, get) => ({
  data: null,
  range: "total",
  scope: "all",
  loading: false,

  setScope: (scope) => {
    set({ scope })
    void get().load()
  },

  setRange: (range) => {
    set({ range })
    void get().load()
  },

  load: async () => {
    const peer = getActivePeer()
    set({ loading: true })
    try {
      const { range, scope } = get()
      const data = await analyticsApi.summary(range, scope === "all" ? undefined : scope)
      // The environment moved on while this was in flight: it belongs to a machine no longer shown.
      if (getActivePeer() !== peer) return
      set({ data, loading: false })
    } catch (err) {
      console.error("[analytics] failed to load:", err)
      if (getActivePeer() === peer) set({ loading: false })
    }
  },

  reset: () => {
    const opened = get().data !== null || get().loading
    set({ data: null, loading: opened })
    if (opened) void get().load()
  },
}))
