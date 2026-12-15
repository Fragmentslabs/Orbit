import { createContext, memo, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import {
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CopyIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  InfoIcon,
  MinusIcon,
  SendIcon,
  Settings2,
  TriangleAlertIcon,
} from "lucide-react"
import { supportsSurface, uiDestination, type DesktopPlatform } from "@shared/ui-destinations"
import type { CustomRendererProps } from "streamdown"
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { useMessageQueueStore } from "@/src/stores/message-queue-store"
import { useSessionStore } from "@/src/stores/session-store"
import {
  evalCondition,
  evalNumber,
  formatValue,
  interpolate,
  sampleFn,
  type Scope,
  type Value,
} from "@/src/lib/orbit-expr"
import { INPUT_TYPES, parseOrbitUi, type OrbitUiBlock } from "@/src/lib/orbit-ui"
import { SETTINGS_TAB_LABEL_KEY } from "@/src/lib/settings-tabs"
import { windowApi } from "@/src/lib/ipc"
import { useSettingsUi } from "@/src/stores/settings-ui"
import { Truncate } from "@/components/ui/truncated-text"
import { ImageLightbox } from "@/src/components/ai/image"
import { AudioPlayerCard } from "@/src/components/messages/audio-part"
import { Hint } from "@/components/ui/hint"
import { useWorkspace } from "@/lib/workspace-context"
import { useWorkspaceSearchStore } from "@/src/stores/workspace-search-store"

/**
 * Inline blocks of the assistant reply (```orbit-ui fence, see
 * src/lib/orbit-ui.ts). They are components of the app itself — no iframe, no frame
 * of their own — that inherit font, color and theme from the chat. Each block enters with a short
 * fade on mount, and since the parser delivers one line at a time, the reply seems
 * to be assembled live.
 *
 * Interactivity: the input components write to a local state of the fence
 * (`Scope`), and everything else reads from it — text with `{expr}`, numbers as an
 * expression, `showIf`. The state lives only on screen: reopening the conversation gives back the
 * initial values.
 */

const SERIES = [
  "var(--primary)",
  "var(--chart-2)",
  "var(--chart-4)",
  "var(--chart-1)",
  "var(--chart-5)",
  "var(--chart-3)",
]

const ENTER = "animate-in fade-in-0 slide-in-from-bottom-1 duration-300"

const TONES = {
  info: { icon: InfoIcon, box: "bg-secondary", icon_: "text-muted-foreground" },
  success: {
    icon: CircleCheckIcon,
    box: "bg-emerald-500/10",
    icon_: "text-emerald-600 dark:text-emerald-400",
  },
  warning: {
    icon: TriangleAlertIcon,
    box: "bg-amber-500/10",
    icon_: "text-amber-600 dark:text-amber-400",
  },
  danger: { icon: CircleAlertIcon, box: "bg-destructive/10", icon_: "text-destructive" },
} as const

type Of<T extends OrbitUiBlock["type"]> = Extract<OrbitUiBlock, { type: T }>

// ── State and context ──────────────────────────────────────────────────────

/** Where the renderer is: the session the `send` buttons talk to. */
export const OrbitUiHostContext = createContext<{ sessionId?: string }>({})

type UiState = {
  scope: Scope
  /** There is some input component: charts stop animating on every change. */
  interactive: boolean
  setValue: (id: string, value: Value) => void
  send: (text: string) => boolean
}

const UiContext = createContext<UiState>({
  scope: {},
  interactive: false,
  setValue: () => {},
  send: () => false,
})

/** Text of the block with the `{expr}` resolved against the current state. */
function useText() {
  const { scope } = useContext(UiContext)
  return (text: string | undefined) => (text ? interpolate(text, scope) : "")
}

const isInputBlock = (block: OrbitUiBlock) => (INPUT_TYPES as readonly string[]).includes(block.type)

function defaultsOf(blocks: OrbitUiBlock[]): Scope {
  const out: Scope = {}
  for (const block of blocks) {
    if (out[(block as { id?: string }).id ?? ""] !== undefined) continue
    switch (block.type) {
      case "slider":
        out[block.id] = block.value ?? block.min
        break
      case "number":
        out[block.id] = block.value
        break
      case "select":
      case "tabs":
        out[block.id] = block.value ?? block.options[0].value
        break
      case "toggle":
        out[block.id] = block.value ?? false
        break
      case "text":
        out[block.id] = block.value ?? ""
        break
    }
  }
  return out
}

/** Sends `text` as a user message in the session; if the agent is busy, it joins the queue. */
function sendToSession(sessionId: string | undefined, text: string): boolean {
  if (!sessionId || !text.trim()) return false
  const store = useSessionStore.getState()
  const mode = store.sessions.find((s) => s.id === sessionId)?.mode ?? "chat"
  const status = store.status[sessionId]
  if (!status || status === "idle" || status === "error") {
    void store.sendMessage(mode, text, { options: {}, sessionId })
  } else {
    useMessageQueueStore.getState().enqueueForSend(sessionId, text, {}, mode)
  }
  return true
}

// ── Display components ─────────────────────────────────────────────────────

/**
 * Card number size according to the length of the already resolved text. The
 * card has a column width, so "R$ 1.234.567,89" does not fit in the large body
 * of "R$ 12k": instead of cutting with an ellipsis, the font drops one step per
 * range, and whatever still does not fit wraps to the next line.
 */
function statSize(value: string): string {
  const n = value.length
  if (n <= 9) return "text-2xl"
  if (n <= 13) return "text-xl"
  if (n <= 18) return "text-lg"
  return "text-base"
}

function Stats({ items }: Of<"stats">) {
  const tx = useText()
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2">
      {items.map((item, i) => {
        const Trend =
          item.trend === "up" ? ArrowUpRightIcon : item.trend === "down" ? ArrowDownRightIcon : MinusIcon
        return (
          <div key={i} className="rounded-xl bg-secondary/70 px-3.5 py-3">
            <div className="text-xs break-words text-muted-foreground">{tx(item.label)}</div>
            <div className={cn("mt-0.5 font-semibold tracking-tight break-words", statSize(tx(item.value)))}>
              {tx(item.value)}
            </div>
            {(item.delta || item.hint) && (
              <div className="mt-1 flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
                {item.delta && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-0.5 font-medium",
                      item.trend === "up" && "text-emerald-600 dark:text-emerald-400",
                      item.trend === "down" && "text-destructive",
                    )}
                  >
                    {item.trend && <Trend className="size-3" />}
                    {tx(item.delta)}
                  </span>
                )}
                {item.hint && <span className="break-words">{tx(item.hint)}</span>}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function Callout({ tone, title, text }: Of<"callout">) {
  const tx = useText()
  const { icon: Icon, box, icon_ } = TONES[tone]
  return (
    <div className={cn("flex gap-2.5 rounded-xl px-3.5 py-3 text-sm", box)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", icon_)} />
      <div className="min-w-0">
        {title && <div className="font-medium">{tx(title)}</div>}
        <div className={cn("text-foreground/90", title && "mt-0.5")}>{tx(text)}</div>
      </div>
    </div>
  )
}

function Steps({ items }: Of<"steps">) {
  const tx = useText()
  return (
    <ol className="flex flex-col">
      {items.map((item, i) => {
        const status = item.status ?? "todo"
        const last = i === items.length - 1
        return (
          <li key={i} className="flex gap-3">
            <div className="flex flex-col items-center">
              <div
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium",
                  status === "done" && "bg-primary text-primary-foreground",
                  status === "active" && "bg-primary/20 text-foreground ring-2 ring-primary",
                  status === "todo" && "bg-secondary text-muted-foreground",
                )}
              >
                {status === "done" ? <CheckIcon className="size-3.5" /> : i + 1}
              </div>
              {!last && <div className="my-1 w-px flex-1 bg-border" />}
            </div>
            <div className={cn("min-w-0 pt-0.5", !last && "pb-3")}>
              <div className={cn("text-sm font-medium", status === "todo" && "text-muted-foreground")}>
                {tx(item.title)}
              </div>
              {item.text && <div className="mt-0.5 text-sm text-muted-foreground">{tx(item.text)}</div>}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

function DataTable({ columns, rows }: Of<"table">) {
  const tx = useText()
  return (
    <div className="overflow-x-auto rounded-xl bg-secondary/40">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            {columns.map((c, i) => (
              <th key={i} className="px-3.5 py-2 font-medium whitespace-nowrap">
                {tx(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className="border-t border-border/60">
              {columns.map((_, c) => (
                <td key={c} className="px-3.5 py-2 align-top">
                  {tx(row[c] ?? "")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const AXIS = { fontSize: 11, fill: "var(--muted-foreground)" }

const TOOLTIP = {
  contentStyle: {
    background: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
    borderRadius: 10,
    fontSize: 12,
  },
  cursor: { fill: "var(--secondary)", opacity: 0.6 },
} as const

type ChartRows = { rows: Record<string, string | number | null>[]; keys: { key: string; name: string }[] }

/** Chart lines: ready-made points (value may be an expression) or sampled functions. */
function chartRows(block: Of<"chart">, scope: Scope, tx: (s: string | undefined) => string): ChartRows {
  const finite = (n: number) => (Number.isFinite(n) ? n : null)
  if (block.data) {
    return {
      rows: block.data.map((d) => ({ label: tx(d.label), value: finite(evalNumber(d.value, scope)) })),
      keys: [{ key: "value", name: tx(block.title) }],
    }
  }
  const [from, to] = block.x!
  const fns = block.fns!
  const series = fns.map((f) => sampleFn(f.fn, from, to, block.steps ?? 24, scope))
  return {
    rows: series[0].map((p, i) => {
      const row: Record<string, string | number | null> = { label: formatValue(p.x) }
      series.forEach((points, j) => (row[`s${j}`] = finite(points[i].y)))
      return row
    }),
    keys: fns.map((f, j) => ({ key: `s${j}`, name: tx(f.name) || `#${j + 1}` })),
  }
}

function Chart(block: Of<"chart">) {
  const { scope, interactive } = useContext(UiContext)
  const tx = useText()
  const { kind, title, unit, xLabel } = block
  const { rows, keys } = useMemo(() => chartRows(block, scope, tx), [block, scope, tx])
  const fmt = (v: unknown) => (typeof v === "number" ? `${formatValue(v)}${unit ? ` ${unit}` : ""}` : "—")
  // With inputs on screen the chart redraws on every slider step: the
  // entrance animation would become a drag trailing the finger.
  const animate = !interactive
  const multi = keys.length > 1
  const margin = { top: 4, right: 8, bottom: xLabel ? 14 : 0, left: -12 }
  const axes = (
    <>
      <CartesianGrid vertical={false} stroke="var(--border)" />
      <XAxis
        dataKey="label"
        tick={AXIS}
        tickLine={false}
        axisLine={false}
        label={xLabel ? { value: xLabel, position: "insideBottom", offset: -8, style: AXIS } : undefined}
      />
      <YAxis tick={AXIS} tickLine={false} axisLine={false} tickFormatter={(v) => formatValue(Number(v), "compact")} />
      <Tooltip {...TOOLTIP} formatter={fmt} />
      {multi && <Legend verticalAlign="top" align="right" height={28} iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />}
    </>
  )
  return (
    <div className="rounded-xl bg-secondary/40 px-3.5 py-3">
      {title && <div className="mb-2 text-sm font-medium">{tx(title)}</div>}
      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          {kind === "pie" ? (
            <PieChart>
              <Pie
                data={rows}
                dataKey={keys[0].key}
                nameKey="label"
                innerRadius="55%"
                outerRadius="85%"
                stroke="none"
                isAnimationActive={animate}
              >
                {rows.map((_, i) => (
                  <Cell key={i} fill={SERIES[i % SERIES.length]} />
                ))}
              </Pie>
              <Tooltip {...TOOLTIP} formatter={fmt} />
            </PieChart>
          ) : kind === "line" ? (
            <LineChart data={rows} margin={margin}>
              {axes}
              {keys.map((k, j) => (
                <Line
                  key={k.key}
                  name={k.name}
                  dataKey={k.key}
                  stroke={SERIES[j % SERIES.length]}
                  strokeWidth={2.5}
                  dot={rows.length <= 12 ? { r: 3, strokeWidth: 0, fill: SERIES[j % SERIES.length] } : false}
                  type="monotone"
                  isAnimationActive={animate}
                />
              ))}
            </LineChart>
          ) : kind === "area" ? (
            <AreaChart data={rows} margin={margin}>
              {axes}
              {keys.map((k, j) => (
                <Area
                  key={k.key}
                  name={k.name}
                  dataKey={k.key}
                  stroke={SERIES[j % SERIES.length]}
                  fill={SERIES[j % SERIES.length]}
                  fillOpacity={0.18}
                  strokeWidth={2.5}
                  type="monotone"
                  isAnimationActive={animate}
                />
              ))}
            </AreaChart>
          ) : (
            <BarChart data={rows} margin={margin}>
              {axes}
              {keys.map((k, j) => (
                <Bar
                  key={k.key}
                  name={k.name}
                  dataKey={k.key}
                  fill={SERIES[j % SERIES.length]}
                  radius={[6, 6, 0, 0]}
                  isAnimationActive={animate}
                />
              ))}
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
      {kind === "pie" && (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {rows.map((d, i) => (
            <span key={i} className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ background: SERIES[i % SERIES.length] }} />
              {d.label}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function Checklist({ items }: Of<"checklist">) {
  const tx = useText()
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map((item, i) => (
        <li key={i} className="flex items-start gap-2.5 text-sm">
          <span
            className={cn(
              "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-md",
              item.done ? "bg-primary text-primary-foreground" : "bg-secondary",
            )}
          >
            {item.done && <CheckIcon className="size-3" />}
          </span>
          <span className={cn(item.done && "text-muted-foreground line-through")}>{tx(item.text)}</span>
        </li>
      ))}
    </ul>
  )
}

function Compare({ items }: Of<"compare">) {
  const tx = useText()
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-2">
      {items.map((item, i) => (
        <div key={i} className="rounded-xl bg-secondary/70 px-3.5 py-3">
          <div className="flex items-center justify-between gap-2">
            <Truncate>
                <div className="truncate text-sm font-semibold">{tx(item.title)}</div>
            </Truncate>
            {item.tag && (
              <span className="shrink-0 rounded-full bg-primary/20 px-2 py-0.5 text-[0.7rem] font-medium">
                {tx(item.tag)}
              </span>
            )}
          </div>
          <ul className="mt-2 flex flex-col gap-1.5">
            {item.points.map((point, p) => (
              <li key={p} className="flex gap-2 text-sm text-foreground/90">
                <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                {tx(point)}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function KeyValue({ items }: Of<"kv">) {
  const tx = useText()
  return (
    <dl className="rounded-xl bg-secondary/40 px-3.5 py-1.5 text-sm">
      {items.map((item, i) => (
        <div key={i} className={cn("flex justify-between gap-4 py-1.5", i > 0 && "border-t border-border/60")}>
          <dt className="text-muted-foreground">{tx(item.label)}</dt>
          <dd className="text-right font-medium">{tx(item.value)}</dd>
        </div>
      ))}
    </dl>
  )
}

function Progress({ items }: Of<"progress">) {
  const { scope } = useContext(UiContext)
  const tx = useText()
  return (
    <div className="flex flex-col gap-3">
      {items.map((item, i) => {
        const raw = evalNumber(item.value, scope)
        const value = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 0
        return (
          <div key={i}>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <Truncate>
                  <span className="truncate">{tx(item.label)}</span>
              </Truncate>
              <span className="shrink-0 text-xs text-muted-foreground">
                {item.hint ? tx(item.hint) : `${formatValue(value, "0")}%`}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
                style={{ width: `${value}%` }}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ── Inputs ─────────────────────────────────────────────────────────────────

const FIELD = "h-8 w-full rounded-lg bg-secondary px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"

function Field({ label, aside, children }: { label?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {(label || aside) && (
        <div className="flex items-baseline justify-between gap-2 text-xs">
          <Truncate>
              <span className="truncate text-muted-foreground">{label}</span>
          </Truncate>
          {aside && <span className="shrink-0 font-medium tabular-nums">{aside}</span>}
        </div>
      )}
      {children}
    </div>
  )
}

function useInput<T extends Value>(id: string, fallback: T) {
  const { scope, setValue } = useContext(UiContext)
  const value = (Object.hasOwn(scope, id) ? scope[id] : fallback) as T
  return [value, (v: Value) => setValue(id, v)] as const
}

/**
 * Slider without the browser's native look (which draws a track with an outline):
 * a thin track filled up to the value (`--fill`, in %) and a knob with a ring
 * in the background color, so that it "cuts out" the track. The knob's negative margin
 * centers its 16px on the track's 6px.
 */
const SLIDER = [
  "h-4 w-full cursor-pointer appearance-none bg-transparent outline-none",
  "[&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:border-0",
  "[&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,var(--primary)_var(--fill),var(--muted)_var(--fill))]",
  "[&::-webkit-slider-thumb]:-mt-[5px] [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none",
  "[&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-0 [&::-webkit-slider-thumb]:bg-primary",
  "[&::-webkit-slider-thumb]:shadow-[0_0_0_3px_var(--background)]",
  "focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-ring/50",
].join(" ")

function SliderInput(block: Of<"slider">) {
  const tx = useText()
  const [value, set] = useInput(block.id, block.value ?? block.min)
  const span = block.max - block.min
  const step = block.step ?? (Number.isInteger(block.min) && Number.isInteger(block.max) ? 1 : span / 100)
  return (
    <Field label={tx(block.label)} aside={`${formatValue(Number(value))}${block.unit ? ` ${block.unit}` : ""}`}>
      <input
        type="range"
        min={block.min}
        max={block.max}
        step={step}
        value={Number(value)}
        onChange={(e) => set(Number(e.target.value))}
        style={{ "--fill": `${span > 0 ? ((Number(value) - block.min) / span) * 100 : 0}%` } as React.CSSProperties}
        className={SLIDER}
        aria-label={block.label}
      />
    </Field>
  )
}

function NumberInput(block: Of<"number">) {
  const tx = useText()
  const [value, set] = useInput(block.id, block.value)
  // Text draft: "1." and "-" are legitimate states of someone typing and would not
  // survive a controlled numeric value.
  const [draft, setDraft] = useState(String(value))
  useEffect(() => {
    if (Number(draft) !== Number(value)) setDraft(String(value))
  }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Field label={tx(block.label)} aside={block.unit}>
      <input
        type="number"
        inputMode="decimal"
        min={block.min}
        max={block.max}
        step={block.step}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value)
          const n = Number(e.target.value)
          if (e.target.value !== "" && Number.isFinite(n)) set(n)
        }}
        className={FIELD}
        aria-label={block.label}
      />
    </Field>
  )
}

function SelectInput(block: Of<"select">) {
  const tx = useText()
  const [value, set] = useInput<Value>(block.id, block.value ?? block.options[0].value)
  return (
    <Field label={tx(block.label)}>
      <select
        value={String(value)}
        onChange={(e) => {
          const picked = block.options.find((o) => String(o.value) === e.target.value)
          if (picked) set(picked.value)
        }}
        className={cn(FIELD, "cursor-pointer")}
        aria-label={block.label ?? block.id}
      >
        {block.options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {tx(o.label)}
          </option>
        ))}
      </select>
    </Field>
  )
}

function Tabs(block: Of<"tabs">) {
  const tx = useText()
  const [value, set] = useInput<Value>(block.id, block.value ?? block.options[0].value)
  return (
    <div role="tablist" className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-full bg-secondary p-0.5">
      {block.options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={String(o.value)}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => set(o.value)}
            className={cn(
              "cursor-pointer rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors",
              active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {tx(o.label)}
          </button>
        )
      })}
    </div>
  )
}

function ToggleInput(block: Of<"toggle">) {
  const tx = useText()
  const [value, set] = useInput(block.id, block.value ?? false)
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg bg-secondary/70 px-3 py-2 text-sm">
      <span className="min-w-0">{tx(block.label)}</span>
      <Switch checked={Boolean(value)} onCheckedChange={(checked) => set(checked)} />
    </label>
  )
}

function TextInput(block: Of<"text">) {
  const tx = useText()
  const [value, set] = useInput(block.id, block.value ?? "")
  return (
    <Field label={tx(block.label)}>
      <input
        type="text"
        value={String(value)}
        placeholder={block.placeholder}
        maxLength={200}
        onChange={(e) => set(e.target.value)}
        className={FIELD}
        aria-label={block.label ?? block.id}
      />
    </Field>
  )
}

function Buttons({ items }: Of<"buttons">) {
  const { scope, setValue, send } = useContext(UiContext)
  const tx = useText()
  const [done, setDone] = useState<number | null>(null)
  const flash = (i: number) => {
    setDone(i)
    setTimeout(() => setDone((d) => (d === i ? null : d)), 1500)
  }
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((item, i) => {
        const text = tx(item.text ?? item.label)
        const selected = item.action === "set" && item.id !== undefined && scope[item.id] === item.value
        const Icon = done === i ? CheckIcon : item.action === "copy" ? CopyIcon : item.action === "send" ? SendIcon : null
        return (
          <Button
            key={i}
            type="button"
            size="lg"
            variant={item.variant === "primary" || selected ? "default" : "outline"}
            className="cursor-pointer rounded-full px-3.5"
            onClick={() => {
              if (item.action === "set") {
                if (item.id !== undefined && item.value !== undefined) setValue(item.id, item.value)
              } else if (item.action === "copy") {
                void navigator.clipboard.writeText(text).then(() => flash(i))
              } else if (send(text)) {
                flash(i)
              }
            }}
          >
            {Icon && <Icon />}
            {tx(item.label)}
          </Button>
        )
      })}
    </div>
  )
}

/**
 * Navigation card: "this lives here, want to go?".
 *
 * Nothing opens by itself — the click is the consent, and the card only exists because the
 * user asked where it was. The path ("Settings → Voice") is built with
 * the same i18n keys as the screen, so renaming the tab renames the card.
 */
function NavBlock({ destination, note }: Of<"nav">) {
  const { t } = useTranslation()
  const tx = useText()
  const openSettings = useSettingsUi((state) => state.openSettings)
  const [opened, setOpened] = useState(false)
  const target = uiDestination(destination)
  const tab = target?.desktop

  // Without a tab on desktop there is nowhere to lead to: a destination that only exists on
  // mobile does not become a card, because an empty card is worse than silence.
  if (!target || !tab) return null

  const path = `${t("settings.title")} → ${t(SETTINGS_TAB_LABEL_KEY[tab])}`

  // The tab disappears on this platform (Computer only has a driver on macOS/Windows,
  // System only exists on Windows): explaining is better than promising.
  if (!supportsSurface(target, "desktop", windowApi.platform as DesktopPlatform)) {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-dashed border-border px-3.5 py-3">
        <Settings2 className="mt-0.5 size-4 shrink-0 text-muted-foreground/60" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">{path}</p>
          <p className="mt-0.5 text-xs text-muted-foreground/80">{t("orbitUi.nav.otherPlatform")}</p>
        </div>
      </div>
    )
  }

  return (
    <button
      type="button"
      onClick={() => {
        openSettings(tab)
        setOpened(true)
      }}
      className="group flex w-full cursor-pointer items-start gap-3 rounded-xl border border-border bg-card px-3.5 py-3 text-left transition-colors hover:border-primary/50 hover:bg-secondary/40"
    >
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
        {opened ? <CheckIcon className="size-4" /> : <Settings2 className="size-4" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{path}</span>
        {note && <span className="mt-0.5 block text-xs text-muted-foreground">{tx(note)}</span>}
      </span>
      <span className="mt-0.5 flex shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground transition-colors group-hover:text-foreground">
        {opened ? t("orbitUi.nav.opened") : t("orbitUi.nav.open")}
        <ArrowUpRightIcon className="size-3.5" />
      </span>
    </button>
  )
}

function Entity({ title, text, image, source, tag }: Of<"entity">) {
  const tx = useText()
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const host = source ? new URL(source).hostname.replace(/^www\./, "") : ""
  const imageSource = source ? { pageUrl: source, imageUrl: image ?? "", host } : undefined
  return (
    <div className="flex gap-3.5">
      {image && !failed && (
        <>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="block h-36 w-28 shrink-0 cursor-zoom-in overflow-hidden rounded-xl border bg-muted/30 transition-colors hover:border-ring sm:h-44 sm:w-32"
          >
            <img src={image} alt={title} loading="lazy" onError={() => setFailed(true)} className="size-full object-cover" />
          </button>
          <ImageLightbox src={image} alt={title} source={imageSource} open={open} onOpenChange={setOpen} />
        </>
      )}
      <div className="min-w-0 flex-1 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-base font-semibold">{tx(title)}</span>
          {tag && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{tx(tag)}</span>}
        </div>
        <p className="mt-1 text-foreground/90">{tx(text)}</p>
      </div>
    </div>
  )
}

/** Audio already in the app (show_audio / audio refs): the reply's own player. */
function AudioBlock({ src, title, durationMs }: Of<"audio">) {
  const { t } = useTranslation()
  const tx = useText()
  return (
    <AudioPlayerCard
      src={src}
      title={tx(title).trim() || t("orbitUi.audio.title")}
      durationMs={durationMs}
    />
  )
}

/** True when `target` is `root` itself or inside it. */
function insideFolder(root: string, target: string): boolean {
  const cleanRoot = root.replace(/[\\/]+$/, "")
  const cleanTarget = target.replace(/[\\/]+$/, "")
  return (
    cleanTarget === cleanRoot ||
    cleanTarget.startsWith(`${cleanRoot}/`) ||
    cleanTarget.startsWith(`${cleanRoot}\\`)
  )
}

function baseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "")
  const parts = trimmed.split(/[\\/]/)
  return parts[parts.length - 1] || trimmed
}

/**
 * A file or folder of the project: name, path in muted text and the buttons to open
 * it. "Show in Finder" only reveals the path; "Open in Orbit" appears when the item
 * belongs to the open code workspace — the files tab views a file, code mode opens
 * a folder in the Explorer.
 */
function FileBlock({ path: rawPath, kind, label }: Of<"file">) {
  const { t } = useTranslation()
  const tx = useText()
  const workspace = useWorkspace()
  const [opened, setOpened] = useState(false)
  const path = rawPath.trim()
  const isFolder = kind === "folder"
  const absolute = /^([\\/]|[A-Za-z]:[\\/]|~)/.test(path)
    ? path
    : workspace.folders[0]
      ? `${workspace.folders[0].replace(/[\\/]+$/, "")}/${path}`
      : path
  const inWorkspace =
    workspace.mode === "code" && workspace.folders.some((root) => insideFolder(root, absolute))
  const name = tx(label).trim() || baseName(path)
  const Icon = isFolder ? FolderIcon : FileTextIcon

  const reveal = () => {
    void window.ipcRenderer.invoke("shell:showItemInFolder", absolute).catch(console.error)
  }
  const openInOrbit = () => {
    if (!inWorkspace) return
    if (isFolder) void workspace.openFolderInCode(absolute)
    else useWorkspaceSearchStore.getState().requestFile(absolute)
    setOpened(true)
  }

  return (
    <div className="flex w-full items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-3">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{name}</span>
        <span className="mt-0.5 block truncate font-mono text-[11px] text-muted-foreground">{path}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {inWorkspace && (
          <Button type="button" size="sm" variant="outline" onClick={openInOrbit}>
            {opened ? <CheckIcon className="size-3.5" /> : <ArrowUpRightIcon className="size-3.5" />}
            {t("orbitUi.file.open")}
          </Button>
        )}
        <Hint label={t("orbitUi.file.reveal")} injectName={false}>
          <Button type="button" size="sm" variant="ghost" onClick={reveal}>
            <FolderOpenIcon className="size-3.5" />
            {t("orbitUi.file.reveal")}
          </Button>
        </Hint>
      </span>
    </div>
  )
}

function Block({ block }: { block: OrbitUiBlock }) {
  switch (block.type) {
    case "stats":
      return <Stats {...block} />
    case "callout":
      return <Callout {...block} />
    case "steps":
      return <Steps {...block} />
    case "table":
      return <DataTable {...block} />
    case "chart":
      return <Chart {...block} />
    case "checklist":
      return <Checklist {...block} />
    case "compare":
      return <Compare {...block} />
    case "kv":
      return <KeyValue {...block} />
    case "progress":
      return <Progress {...block} />
    case "slider":
      return <SliderInput {...block} />
    case "number":
      return <NumberInput {...block} />
    case "select":
      return <SelectInput {...block} />
    case "tabs":
      return <Tabs {...block} />
    case "toggle":
      return <ToggleInput {...block} />
    case "text":
      return <TextInput {...block} />
    case "buttons":
      return <Buttons {...block} />
    case "nav":
      return <NavBlock {...block} />
    case "entity":
      return <Entity {...block} />
    case "audio":
      return <AudioBlock {...block} />
    case "file":
      return <FileBlock {...block} />
  }
}

type Layout = { start: number; blocks: OrbitUiBlock[]; grouped: boolean }

/**
 * Consecutive inputs (except tabs) share a grid: four sliders in
 * sequence become a panel, not a column of four strips.
 */
function layoutOf(blocks: OrbitUiBlock[]): Layout[] {
  const out: Layout[] = []
  blocks.forEach((block, index) => {
    const groupable = isInputBlock(block) && block.type !== "tabs"
    const last = out[out.length - 1]
    if (groupable && last?.grouped) last.blocks.push(block)
    else out.push({ start: index, blocks: [block], grouped: groupable })
  })
  return out
}

/** Renderer of the `orbit-ui` fence, plugged into Streamdown (plugins.renderers). */
export const OrbitUiRenderer = memo(function OrbitUiRenderer({ code, isIncomplete }: CustomRendererProps) {
  const { sessionId } = useContext(OrbitUiHostContext)
  const { blocks, pending } = useMemo(() => parseOrbitUi(code, isIncomplete), [code, isIncomplete])
  const defaults = useMemo(() => defaultsOf(blocks), [blocks])
  const [overrides, setOverrides] = useState<Scope>({})
  const scope = useMemo(() => ({ ...defaults, ...overrides }), [defaults, overrides])
  const layout = useMemo(() => layoutOf(blocks), [blocks])

  const state = useMemo<UiState>(
    () => ({
      scope,
      interactive: blocks.some(isInputBlock),
      setValue: (id, value) => setOverrides((prev) => ({ ...prev, [id]: value })),
      send: (text) => sendToSession(sessionId, text),
    }),
    [scope, blocks, sessionId],
  )

  if (blocks.length === 0 && !pending) return null
  return (
    <UiContext.Provider value={state}>
      <div className="my-3 flex flex-col gap-3">
        {layout.map((group) => {
          const visible = group.blocks.filter((b) => evalCondition((b as { showIf?: string }).showIf, scope))
          if (visible.length === 0) return null
          if (!group.grouped) {
            return (
              <div key={group.start} className={ENTER}>
                <Block block={visible[0]} />
              </div>
            )
          }
          return (
            <div
              key={group.start}
              className="grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] items-end gap-x-4 gap-y-3 rounded-xl bg-secondary/40 px-3.5 py-3"
            >
              {visible.map((block, i) => (
                <div key={i} className={ENTER}>
                  <Block block={block} />
                </div>
              ))}
            </div>
          )
        })}
        {pending && <Skeleton className="h-16 w-full rounded-xl bg-secondary/60" />}
      </div>
    </UiContext.Provider>
  )
})
