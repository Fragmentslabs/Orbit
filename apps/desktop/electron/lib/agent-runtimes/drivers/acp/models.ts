import type { RuntimeModelInfo } from '@shared/agent-runtimes'
import { type AcpConfigOption, parseConfigOptions } from './config-options'

/**
 * The models of an ACP agent, wherever it says them. The protocol has three places and the
 * agents differ: a `model` config option of the new session (OpenCode), the `models` state of
 * the new session (Gemini, Codex), or the agent's own `_meta` on `initialize` (Grok, which says
 * them before any sign-in).
 */

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export interface AcpModelState {
  current?: string
  models: RuntimeModelInfo[]
}

function modelsFromState(state: unknown): AcpModelState | null {
  if (!isRecord(state) || !Array.isArray(state.availableModels)) return null
  const models: RuntimeModelInfo[] = []
  for (const item of state.availableModels) {
    if (!isRecord(item) || typeof item.modelId !== 'string') continue
    const meta = isRecord(item._meta) ? item._meta : undefined
    const contextWindow = typeof meta?.totalContextTokens === 'number' ? meta.totalContextTokens : undefined
    models.push({
      id: item.modelId,
      name: typeof item.name === 'string' && item.name ? item.name : item.modelId,
      ...(contextWindow ? { contextWindow } : {}),
    })
  }
  if (models.length === 0) return null
  return { ...(typeof state.currentModelId === 'string' ? { current: state.currentModelId } : {}), models }
}

export function modelsFromConfigOptions(options: AcpConfigOption[]): AcpModelState | null {
  const option = options.find((o) => o.category === 'model')
  if (!option || option.options.length === 0) return null
  return {
    ...(option.currentValue ? { current: option.currentValue } : {}),
    models: option.options.map((o) => ({ id: o.value, name: o.name })),
  }
}

/** `initialize` result and `session/new` result in, the first place that has models out. */
export function parseAcpModels(initialized: unknown, created: unknown): AcpModelState | null {
  const session = isRecord(created) ? created : {}
  const init = isRecord(initialized) ? initialized : {}
  const meta = isRecord(init._meta) ? init._meta : {}
  return (
    modelsFromConfigOptions(parseConfigOptions(session.configOptions)) ??
    modelsFromState(session.models) ??
    modelsFromState(isRecord(session._meta) ? session._meta.modelState : undefined) ??
    modelsFromState(meta.modelState)
  )
}
