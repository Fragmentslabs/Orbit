import { useAppSettings } from "@/src/stores/app-settings"
import { ThinkingMenu } from "@/src/components/thinking-menu"

/** Reasoning of the dictation polish model: off unless the person turns it on. */
export function PolishThinkingMenu() {
  const model = useAppSettings((s) => s.settings.dictationPolishModel)
  const value = useAppSettings((s) => s.settings.dictationPolishReasoning)
  const update = useAppSettings((s) => s.update)
  return <ThinkingMenu model={model} value={value} onChange={(next) => update({ dictationPolishReasoning: next })} />
}
