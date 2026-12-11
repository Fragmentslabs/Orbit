import { useCallback, useMemo } from "react"
import type { OrchestrationSettings, ReasoningConfig } from "@shared/chat"
import { DEFAULT_ORCHESTRATION_SETTINGS, normalizeOrchestrationSettings } from "@shared/chat"
import type { WorkerConfigSnapshot } from "@shared/companion"
import { peersApi } from "@/src/lib/ipc"
import { EMPTY_SYNC } from "@/src/lib/remote-sync"
import { useProviderStore, type SelectedModel } from "@/src/stores/provider-store"
import { useRemoteSyncStore } from "@/src/stores/remote-sync-store"

/**
 * The settings of the delegated modes (subagent / orchestra workers, the conductor, the orchestra's
 * behaviour and the Vision model) of ONE machine: this one's (provider store) or a paired desktop's
 * (its mirror, written back through `worker-config:set`). The settings dialogs read and write through
 * this, so the same modal edits either machine.
 */
export interface DelegationSettings {
  workerModel: SelectedModel | null
  workerReasoning: ReasoningConfig | null
  orchestratorModel: SelectedModel | null
  orchestratorReasoning: ReasoningConfig | null
  visionModel: SelectedModel | null
  orchestration: OrchestrationSettings
  setWorkerModel: (model: SelectedModel | null) => void
  setWorkerReasoning: (reasoning: ReasoningConfig | null) => void
  setOrchestratorModel: (model: SelectedModel | null) => void
  setOrchestratorReasoning: (reasoning: ReasoningConfig | null) => void
  setVisionModel: (model: SelectedModel | null) => void
  setOrchestration: (patch: Partial<OrchestrationSettings>) => void
}

const asModel = (m: { providerId: string; modelId: string } | null | undefined): SelectedModel | null =>
  m ? { providerId: m.providerId, modelId: m.modelId } : null

export function useDelegationSettings(peerId?: string): DelegationSettings {
  const local = {
    workerModel: useProviderStore((s) => s.workerModel),
    workerReasoning: useProviderStore((s) => s.workerReasoning),
    orchestratorModel: useProviderStore((s) => s.orchestratorModel),
    orchestratorReasoning: useProviderStore((s) => s.orchestratorReasoning),
    visionModel: useProviderStore((s) => s.visionModel),
    orchestration: useProviderStore((s) => s.orchestrationSettings),
    setWorkerModel: useProviderStore((s) => s.setWorkerModel),
    setWorkerReasoning: useProviderStore((s) => s.setWorkerReasoning),
    setOrchestratorModel: useProviderStore((s) => s.setOrchestratorModel),
    setOrchestratorReasoning: useProviderStore((s) => s.setOrchestratorReasoning),
    setVisionModel: useProviderStore((s) => s.setVisionModel),
    setOrchestration: useProviderStore((s) => s.setOrchestrationSettings),
  }
  const config = useRemoteSyncStore((s) => (peerId ? (s.byPeer[peerId] ?? EMPTY_SYNC).workerConfig : undefined))
  const apply = useRemoteSyncStore((s) => s.apply)

  // A change goes to the screen at once (the mirror) and to that machine, which applies it and echoes it.
  const write = useCallback(
    (patch: Partial<WorkerConfigSnapshot>) => {
      if (!peerId || !config) return
      const next: WorkerConfigSnapshot = { ...config, ...patch }
      apply(peerId, { type: "worker-config:change", config: next })
      void peersApi.request(peerId, { type: "worker-config:set", config: next }).catch(() => {})
    },
    [peerId, config, apply],
  )

  const remote = useMemo<DelegationSettings | null>(() => {
    if (!peerId || !config) return null
    return {
      workerModel: asModel(config.workerModel),
      workerReasoning: config.workerReasoning ?? null,
      orchestratorModel: asModel(config.orchestratorModel),
      orchestratorReasoning: config.orchestratorReasoning ?? null,
      visionModel: asModel(config.visionModel),
      orchestration: config.orchestration ? normalizeOrchestrationSettings(config.orchestration) : DEFAULT_ORCHESTRATION_SETTINGS,
      setWorkerModel: (model) => write({ workerModel: model }),
      setWorkerReasoning: (reasoning) => write({ workerReasoning: reasoning }),
      setOrchestratorModel: (model) => write({ orchestratorModel: model }),
      setOrchestratorReasoning: (reasoning) => write({ orchestratorReasoning: reasoning }),
      setVisionModel: (model) => write({ visionModel: model }),
      setOrchestration: (patch) =>
        write({ orchestration: normalizeOrchestrationSettings({ ...(config.orchestration ?? DEFAULT_ORCHESTRATION_SETTINGS), ...patch }) }),
    }
  }, [peerId, config, write])

  return remote ?? local
}
