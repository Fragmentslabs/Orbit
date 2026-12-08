import { Server, Terminal } from "lucide-react"
import { runtimeIdOf, runtimeLogoId } from "@shared/agent-runtimes"
import { ModelSelectorLogo } from "@/src/components/ai/model-selector"
import { cn } from "@/lib/utils"

/**
 * The logo of a provider. An agent CLI shows the logo of the company behind the plan (see `runtimeLogoId`);
 * the logos come from the same catalog (models.dev) as every other provider.
 */
/** The models.dev logo id of a provider, or null when it has none (a custom endpoint, an unknown agent). */
export function logoIdOf(providerId: string): string | null {
  if (runtimeIdOf(providerId)) return runtimeLogoId(providerId)
  if (providerId.startsWith("custom:")) return null
  return providerId
}

export function ProviderIcon({ id, className }: { id: string; className?: string }) {
  const logo = logoIdOf(id)
  const box = cn("flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted", className)
  if (logo) {
    return (
      <span className={box} aria-hidden="true">
        <ModelSelectorLogo provider={logo} className="size-4" />
      </span>
    )
  }
  const Fallback = id.startsWith("custom:") ? Server : Terminal
  return (
    <span className={box} aria-hidden="true">
      <Fallback className="size-4 text-muted-foreground" />
    </span>
  )
}
