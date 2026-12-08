import type { ReactNode } from "react"
import { AlertTriangle, CheckCircle2, Info, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

/**
 * Body of one settings tab. The dialog already shows the tab icon, title and
 * description, so a panel starts straight at its first section.
 */
export function SettingsPage({ children }: { children: ReactNode }) {
  return <div className="flex h-full flex-col gap-5 overflow-y-auto pb-6 pr-1">{children}</div>
}

/** A titled group of rows. The title has a thin line after it. */
export function SettingsSection({
  title,
  description,
  children,
}: {
  title?: string
  description?: string
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-2">
      {title && (
        <div className="flex items-center gap-2">
          <h3 className="shrink-0 text-xs font-medium text-muted-foreground">{title}</h3>
          <div className="h-px flex-1 bg-border" />
        </div>
      )}
      {description && <p className="text-[11px] leading-tight text-muted-foreground">{description}</p>}
      {children}
    </section>
  )
}

const NOTICE_TONE = {
  info: { icon: Info, className: "border-primary/20 bg-primary/5 text-muted-foreground" },
  warning: { icon: AlertTriangle, className: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400" },
  success: { icon: CheckCircle2, className: "border-green-500/30 bg-green-500/10 text-green-600" },
  error: { icon: AlertTriangle, className: "border-red-500/30 bg-red-500/10 text-red-600" },
} as const

/** Note inside a section: a hint, a warning, or the result of an action. */
export function SettingNotice({ tone = "info", children }: { tone?: keyof typeof NOTICE_TONE; children: ReactNode }) {
  const { icon: Icon, className } = NOTICE_TONE[tone]
  return (
    <div className={cn("flex items-start gap-2 rounded-lg border p-3 text-xs leading-relaxed", className)}>
      <Icon className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** Choice between a few short options, in one line. */
export function SettingSegment<T extends string>({
  value,
  options,
  onChange,
  disabled,
  className,
}: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
  disabled?: boolean
  className?: string
}) {
  return (
    <div role="radiogroup" className={cn("inline-flex rounded-md border border-input p-0.5", disabled && "opacity-50", className)}>
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex-1 whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors",
              active ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Settings row: icon, title, description and the control on the right —
 * the same drawing as the notification toggles and "Create folders".
 * Without `children` it is a plain information row.
 */
export function SettingRow({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon
  title: string
  description?: string
  children?: ReactNode
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-accent/50">
      <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
        <Icon className="size-4 text-muted-foreground" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium">{title}</p>
        {description && <p className="text-[11px] leading-tight text-muted-foreground">{description}</p>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  )
}

/**
 * Settings card for a control that needs room: icon, title and description on top, the control
 * below it, all inside one card. `trailing` is a small control on the title's right (a switch).
 * Without `children` it is a title row with only the trailing control.
 */
export function SettingCard({
  icon: Icon,
  title,
  description,
  trailing,
  children,
}: {
  icon: LucideIcon
  title: string
  description?: ReactNode
  trailing?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-start gap-3">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
          <Icon className="size-4 text-muted-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium">{title}</p>
          {description && <p className="text-[11px] leading-tight text-muted-foreground">{description}</p>}
        </div>
        {trailing && <div className="flex shrink-0 items-center gap-2">{trailing}</div>}
      </div>
      {/* pl-11 = icon (size-8) + gap-3: the content lines up with the text above, not with the icon. */}
      {children && <div className="mt-2.5 pl-11">{children}</div>}
    </div>
  )
}

export function SettingSwitch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors ${
        checked ? "bg-primary" : "bg-input"
      }`}
    >
      <span
        className={`pointer-events-none block size-4 rounded-full bg-background shadow-sm ring-0 transition-transform ${
          checked ? "translate-x-4" : "translate-x-0"
        }`}
      />
    </button>
  )
}

/** Select of fixed options. The values travel as string (the Select is a string one). */
export function SettingSelect<T extends string>({
  value,
  options,
  onChange,
  disabled,
}: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
  /** Option exists but depends on something else being on (e.g. voice). */
  disabled?: boolean
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v as T)} disabled={disabled}>
      <SelectTrigger className="min-w-40" disabled={disabled}>
        <SelectValue>{(v) => options.find((o) => o.value === v)?.label ?? v}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
