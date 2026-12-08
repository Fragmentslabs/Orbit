import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { formatTime } from "@/src/lib/format"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"

interface UserMessageNavItem {
  id: string
  text: string
  /** Timestamp (epoch ms) of the message — shown in the tooltip footer */
  time: number
}

interface UserMessageNavProps {
  items: UserMessageNavItem[]
  activeId: string | null
  onSelect: (id: string) => void
  /** IDs of user messages that generated a plan — they get a highlight in the primary color */
  planIds?: Set<string>
}

export function UserMessageNav({ items, activeId, onSelect, planIds }: UserMessageNavProps) {
  const { i18n } = useTranslation()
  if (items.length < 2) return null

  return (
    // The layout never changes on hover: every item is a fixed-size, contiguous hit area (no gaps),
    // and only the little bar inside it animates. That way the target never moves under the cursor.
    <nav className="group pointer-events-auto absolute left-1 top-3 z-30 flex flex-col items-stretch py-1">
      <TooltipProvider delay={120}>
        {items.map((item) => {
          const isPlan = planIds?.has(item.id)
          const isActive = item.id === activeId
          const formattedTime = formatTime(item.time, i18n.language)
          return (
            <Tooltip key={item.id}>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={() => onSelect(item.id)}
                    className="peer/item pointer-events-auto flex h-[18px] w-11 cursor-pointer items-center pl-2 outline-none"
                    aria-label={item.text}
                    aria-current={isActive ? "true" : undefined}
                  >
                    <span
                      className={cn(
                        "block rounded-full transition-[width,height,background-color,box-shadow] duration-150 ease-out",
                        // The whole group widens on hover; the hovered/focused item stands out a bit more.
                        "h-1.5 group-hover:h-2",
                        isActive ? "w-5 group-hover:w-8" : "w-2 group-hover:w-7",
                        isPlan
                          ? isActive
                            ? "bg-primary shadow-sm shadow-primary/40"
                            : "bg-primary/60 group-hover:bg-primary/80"
                          : isActive
                            ? "bg-foreground shadow-sm"
                            : "bg-muted-foreground/40 group-hover:bg-muted-foreground/70",
                      )}
                    />
                  </button>
                }
              />
              <TooltipContent side="right" align="center" sideOffset={2} className="bg-popover text-popover-foreground">
                <span className="line-clamp-2 max-w-40 text-xs">{item.text}</span>
                <span className="mt-1 block text-[10px] tabular-nums text-muted-foreground/70">
                  {formattedTime}
                </span>
              </TooltipContent>
            </Tooltip>
          )
        })}
      </TooltipProvider>
    </nav>
  )
}
