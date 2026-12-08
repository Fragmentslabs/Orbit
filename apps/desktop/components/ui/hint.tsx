import type { ReactElement } from "react"

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"

interface HintProps {
  /** Label of the control. It becomes the tooltip and the accessible name. */
  label: string
  side?: "top" | "right" | "bottom" | "left"
  align?: "start" | "center" | "end"
  /** Secondary line(s) under the label, muted: what the control does, or a hidden gesture such as "right-click to adjust". */
  description?: string
  /** Does not open the tooltip — for text that only needs it when it is cut. */
  disabled?: boolean
  /** Does not inject `aria-label`: for text already visible, whose name comes from the content. */
  injectName?: boolean
  /** Milliseconds before the tooltip appears (the app default is instant). The composer's
   *  buttons use 300, like the mode toggles, so the tooltip does not flash as the pointer
   *  just passes over them. */
  delay?: number
  /** The controlled element: a <button>, a <Button>, a <span>. */
  children: ReactElement
}

/**
 * Label of a control that has no visible text.
 *
 * Orbit does not use the native `title`: on macOS it takes about a second, does not
 * follow the theme and never shows up on touch. This wrapper delivers the three things at
 * once — the app's tooltip, the `aria-label` and the name the screen reader
 * announces — without touching the visuals of the element, which keeps being what the
 * caller passed.
 *
 * The `aria-label` is only injected when the element does not bring its own, so as not to
 * overwrite a more specific hand-written name.
 *
 * NEVER pass a `Hint` as the `render` element of another trigger (`render={<Hint …><button/>}</Hint>`).
 * Base UI merges the render element's own props and children over the trigger's, and this
 * component only reads the props it knows: the trigger's handlers, its ref, its id and its
 * children are all dropped — the button comes out empty, unclickable and, in a toolbar,
 * invisible. Compose the other way around: `<Hint…><DropdownMenuTrigger
 * render={<button>{content}</button>} /></Hint>` — then both triggers end up on the same node.
 */
/** Tooltip body: the label on top, the explanatory lines stacked below it. The tooltip is an inline flex row, so without the column wrapper the lines would sit side by side. */
function HintBody({ label, lines }: { label: string; lines?: (string | undefined | false)[] }) {
  const extra = (lines ?? []).filter((line): line is string => !!line)
  return (
    <span className="flex flex-col gap-0.5">
      <span className="font-medium">{label}</span>
      {extra.map((line) => (
        <span key={line} className="text-[11px] leading-snug opacity-70">
          {line}
        </span>
      ))}
    </span>
  )
}

function Hint({ label, description, side = "bottom", align, disabled, injectName = true, delay, children }: HintProps) {
  if (!label) return children

  const hasName = Boolean((children.props as { "aria-label"?: string })?.["aria-label"])
  const name = injectName && !hasName ? { "aria-label": label } : {}

  const tooltip = (
    <Tooltip disabled={disabled}>
      <TooltipTrigger render={children} {...name} />
      <TooltipContent side={side} align={align}>
        {description ? <HintBody label={label} lines={[description]} /> : label}
      </TooltipContent>
    </Tooltip>
  )
  return delay === undefined ? tooltip : <TooltipProvider delay={delay}>{tooltip}</TooltipProvider>
}

export { Hint, HintBody }
