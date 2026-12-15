import { ArtifactActivity } from "@/src/components/artifact/artifact-activity"
import { isEmbeddedArtifactChat } from "@shared/artifacts"
import { sessionIcon } from "@/src/components/agent-meta"
import { useAgents } from "@/src/stores/agents-store"
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { createPortal } from "react-dom"
import { useDraggable } from "@dnd-kit/core"
import { useShallow } from "zustand/react/shallow"
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  Bot,
  Check,
  CheckSquare,
  ChevronDown,
  Ellipsis,
  ExternalLink,
  Folder,
  FolderPlus,
  GitFork,
  Heart,
  Loader2,
  MessageSquare,
  MessagesSquare,
  Monitor,
  Moon,
  Pencil,
  Phone,
  Pin,
  PinOff,
  Plus,
  Settings,
  SlidersHorizontal,
  Smartphone,
  Square,
  Sun,
  Terminal,
  Trash2,
  Wand2,
  WifiOff,
  X,
} from "lucide-react"

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarSeparator,
} from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"
import { useTheme } from "@/components/theme-provider"
import { useWorkspace, WorkspaceMode } from "@/lib/workspace-context"
import { DeleteChatDialog } from "@/src/components/delete-chat-dialog"
import { NewFolderDialog } from "@/src/components/new-folder-dialog"
import { usePanelStore } from "@/src/stores/panel-store"
import { VIEW_ICONS } from "@/lib/view-icons"
import { useLabStore } from "@/src/stores/lab-store"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { ConfirmDialog } from "@/components/ui/alert-dialog"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { sessionActivityMap, type FolderInfo, type SessionInfo } from "@shared/chat"
import { useMessageQueueStore, startMessageScheduler } from "@/src/stores/message-queue-store"
import { useSessionStore } from "@/src/stores/session-store"
import { useFragmentsStore } from "@/src/stores/fragments-store"
import { useRoutinesStore } from "@/src/stores/routines-store"
import { unreadByRoutine } from "@/src/lib/routine-unread"
import { FragmentIcon } from "@/src/components/fragments/fragment-icon"
import { useVoiceActivity } from "@/src/stores/voice-activity"
import { useSettingsUi } from "@/src/stores/settings-ui"
import { KO_FI_URL } from "@/src/lib/appLinks"
import {
  useDraggedMovableSession,
  useSidebarDropTarget,
  type SessionDragData,
  type SidebarDropTarget,
} from "@/src/components/session-drag"
import { ConnectAppDialog } from "@/components/connect-app-dialog"
import { EnvironmentSelector } from "@/src/components/peers/environment-selector"
import { RunningElsewhere } from "@/src/components/peers/running-elsewhere"
import { EMPTY_LIST, isRemoteRunning, startPeersMirror, usePeersStore } from "@/src/stores/peers-store"
import { forkRemoteSession, remoteIdOf, useRemoteRequest, useRemoteSessionActions } from "@/src/hooks/use-remote-session-actions"
import { Truncate } from "@/components/ui/truncated-text"
import { orderedIds, rangeBetween } from "@/src/lib/range-selection"

type MenuItem = { icon: React.ReactNode; label: string; onSelect: () => void; separator?: boolean; destructive?: boolean }

/** Batch selection mode — activated by the "Select" option of the actions menu.
 *  It provides the toggle of ids (chats and folders) and sets/lifts context through the hook. */
interface SelectionContextValue {
  selectionMode: boolean
  selectedIds: Set<string>
  selectedFolderIds: Set<string>
  toggle: (id: string) => void
  /**
   * Shift+click: selects every chat from the last one marked to `id`, in the order the rows are
   * shown. `fallbackAnchor` (the open chat) stands in when nothing was marked yet.
   */
  selectRange: (id: string, fallbackAnchor?: string | null) => void
  /** `chatIds`: the chats of a folder the local store does not know (a folder of another desktop). */
  toggleFolder: (id: string, chatIds?: string[]) => void
  enterSelectionMode: (initialId?: string, initialFolderId?: string, chatIds?: string[]) => void
  exitSelectionMode: () => void
  clearSelection: () => void
}
const SelectionContext = createContext<SelectionContextValue>({
  selectionMode: false,
  selectedIds: new Set<string>(),
  selectedFolderIds: new Set<string>(),
  toggle: () => {},
  selectRange: () => {},
  toggleFolder: () => {},
  enterSelectionMode: () => {},
  exitSelectionMode: () => {},
  clearSelection: () => {},
})
const useSelection = () => useContext(SelectionContext)

function SelectionProvider({ children }: { children: React.ReactNode }) {
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(new Set())

  // The row the last plain click marked: where a Shift+click starts its range.
  const anchorRef = useRef<string | null>(null)

  const toggle = useCallback((id: string) => {
    anchorRef.current = id
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const selectRange = useCallback((id: string, fallbackAnchor?: string | null) => {
    // The order is the one on screen: the rows carry their id, and a collapsed folder has none.
    const order = orderedIds(
      Array.from(document.querySelectorAll<HTMLElement>("[data-session-row]"), (row) => row.dataset.sessionRow),
    )
    const range = rangeBetween(order, anchorRef.current ?? fallbackAnchor, id)
    if (range.length === 0) return
    if (anchorRef.current === null) anchorRef.current = fallbackAnchor && order.includes(fallbackAnchor) ? fallbackAnchor : id
    setSelectionMode(true)
    setSelectedIds((prev) => new Set([...prev, ...range]))
  }, [])

  const toggleFolder = useCallback((id: string, override?: string[]) => {
    // Chats of the folder that appear under it (archiving state equal to the
    // folder's) follow the selection — the user can uncheck them later.
    const { folders, sessions } = useSessionStore.getState()
    const folderArchived = folders.find((f) => f.id === id)?.archived ?? false
    const chatIds = override ?? sessions
      .filter((s) => s.folderId === id && s.archived === folderArchived)
      .map((s) => s.id)
    setSelectedFolderIds((prev) => {
      const next = new Set(prev)
      const selecting = !next.has(id)
      if (selecting) next.add(id)
      else next.delete(id)
      setSelectedIds((prevIds) => {
        const nextIds = new Set(prevIds)
        for (const cid of chatIds) {
          if (selecting) nextIds.add(cid)
          else nextIds.delete(cid)
        }
        return nextIds
      })
      return next
    })
  }, [])

  const enterSelectionMode = useCallback((initialId?: string, initialFolderId?: string, override?: string[]) => {
    anchorRef.current = initialId ?? null
    setSelectionMode(true)
    if (initialFolderId && override) {
      setSelectedIds(new Set(override))
    } else if (initialFolderId) {
      const { folders, sessions } = useSessionStore.getState()
      const folderArchived = folders.find((f) => f.id === initialFolderId)?.archived ?? false
      setSelectedIds(
        new Set(
          sessions
            .filter((s) => s.folderId === initialFolderId && s.archived === folderArchived)
            .map((s) => s.id),
        ),
      )
    } else if (initialId) {
      setSelectedIds(new Set([initialId]))
    }
    if (initialFolderId) {
      setSelectedFolderIds(new Set([initialFolderId]))
    }
  }, [])

  const exitSelectionMode = useCallback(() => {
    anchorRef.current = null
    setSelectionMode(false)
    setSelectedIds(new Set())
    setSelectedFolderIds(new Set())
  }, [])

  const clearSelection = useCallback(() => {
    anchorRef.current = null
    setSelectedIds(new Set())
    setSelectedFolderIds(new Set())
  }, [])

  // Auto-exit selection mode when nothing is selected
  useEffect(() => {
    if (selectionMode && selectedIds.size === 0 && selectedFolderIds.size === 0) {
      setSelectionMode(false)
    }
  }, [selectedIds.size, selectedFolderIds.size, selectionMode])

  return (
    <SelectionContext.Provider
      value={{
        selectionMode,
        selectedIds,
        selectedFolderIds,
        toggle,
        selectRange,
        toggleFolder,
        enterSelectionMode,
        exitSelectionMode,
        clearSelection,
      }}
    >
      {children}
    </SelectionContext.Provider>
  )
}

function NewChatButton() {
  const { t } = useTranslation()
  const { mode, setView, setFolders } = useWorkspace()
  const selectSession = useSessionStore((s) => s.selectSession)
  return (
    // The original outline Button (its background and border), with the height, padding and
    // text size of the sidebar rows — SidebarMenuButton's own outline variant has another look.
    <Button
      variant="outline"
      className="h-8 w-full justify-start gap-2 p-2 text-xs hover:bg-sidebar-accent hover:text-sidebar-accent-foreground [&_svg:not([class*='size-'])]:size-4"
      onClick={() => {
        setView("chat")
        // New session inherits the working folders of the last chat of the mode
        if (mode === "code") {
          const last = [...useSessionStore.getState().sessions]
            .filter((s) => s.mode === "code" && !s.archived && !s.parentId && !!s.directory)
            .sort((a, b) => b.updatedAt - a.updatedAt)[0]
          if (last) setFolders([last.directory!, ...(last.extraDirectories ?? [])])
        }
        void selectSession(mode, null)
      }}
    >
      <Plus className="size-4" />
      {mode === "chat" ? t("sidebar.newChat") : t("sidebar.newSession")}
    </Button>
  )
}

/**
 * Pipeline: a page of code mode, right below "new session". It is not an input
 * toggle — it is another way of working (a task pipeline, without a chat), so it
 * lives in the navigation, not among the modes of a conversation.
 */
/** A page's icon in its sidebar row; the map is shared with the standard header. */
function NavIcon({ view }: { view: keyof typeof VIEW_ICONS }) {
  const Icon = VIEW_ICONS[view]
  return Icon ? <Icon className="size-4" /> : null
}

function PipelineButton() {
  const { t } = useTranslation()
  const { mode, view, setView } = useWorkspace()
  const active = view === "pipeline"
  if (mode !== "code") return null
  return (
    <SidebarMenuButton isActive={active} onClick={() => setView(active ? "chat" : "pipeline")}>
      <NavIcon view="pipeline" />
      {t("pipeline.title")}
    </SidebarMenuButton>
  )
}

/**
 * The chevron that opens/closes the list hanging under a nav row. A button of its own:
 * the row keeps doing what it always did (navigate to the page), the chevron only folds
 * the list — a row with two jobs would break the click people already know.
 */
/** The look of every small control that lives inside a sidebar row — the section
 *  chevron, the sub-chat chevron, the row's action buttons: one box, one hover.
 *  `cursor-pointer` is not decoration: Tailwind v4 leaves `button` with the default
 *  cursor, and a bare icon then does not look clickable. */
const ROW_CONTROL =
  "flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[calc(var(--radius-sm)-2px)] text-sidebar-foreground/60 ring-sidebar-ring transition-colors outline-hidden hover:bg-sidebar-accent-foreground/15 hover:text-sidebar-accent-foreground focus-visible:ring-2 [&>svg]:size-3.5 [&>svg]:shrink-0"

function SectionToggle({ open, label, onToggle, busy = false }: {
  open: boolean
  label: string
  onToggle: () => void
  /** A dot on the chevron while the closed list holds something alive (a routine running). */
  busy?: boolean
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
      className={cn(ROW_CONTROL, "absolute top-1/2 right-1 -translate-y-1/2 group-hover/nav:text-sidebar-accent-foreground")}
    >
      <ChevronDown className={cn("transition-transform", !open && "-rotate-90")} />
      {busy && <span className="absolute top-0.5 right-0.5 size-1.5 animate-pulse rounded-full bg-primary" />}
    </button>
  )
}

/** One row of the list under a nav button (fragments, routines). */
function NavSubItem({ icon, label, isActive, muted, onClick, trailing }: {
  icon?: React.ReactNode
  label: string
  isActive?: boolean
  /** A row that is there for completeness (a paused routine, "view all"). */
  muted?: boolean
  onClick: () => void
  trailing?: React.ReactNode
}) {
  return (
    <SidebarMenuSubItem>
      <SidebarMenuSubButton
        isActive={isActive}
        // A <button> neither stretches on its own nor inherits the left alignment of the
        // <a> rows (a button centres its own text): fill the width and pin the label to
        // the left edge, so the list lines up with the rest of the sidebar.
        className={cn("w-full justify-start text-left", muted && "text-sidebar-foreground/60")}
        render={<button type="button" />}
        onClick={onClick}
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {trailing}
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  )
}

/**
 * Routines: scheduled chats, one list wherever the person is. The sidebar shows the same
 * set as the page.
 *
 * What earns a row: an active routine, one firing right now, or a paused one whose last
 * execution nobody has read yet. A routine that runs once turns itself off after firing,
 * and its result would otherwise only exist inside the routines screen.
 */
function RoutinesButton() {
  const { t } = useTranslation()
  const { view, setView } = useWorkspace()
  const routines = useRoutinesStore((s) => s.routines)
  const runs = useRoutinesStore((s) => s.runs)
  const unread = useSessionStore((s) => s.unreadCounts)
  const loaded = useRoutinesStore((s) => s.loaded)
  const load = useRoutinesStore((s) => s.load)
  const openId = useRoutinesStore((s) => s.openId)
  const open = useRoutinesStore((s) => s.open)
  const [expanded, setExpanded] = useState(() => loadSectionOpen(NAV_SECTION_KEYS.routines, false))
  const active = view === "routines"

  // The list exists before the page is ever opened.
  useEffect(() => {
    if (!loaded) void load()
  }, [loaded, load])

  const running = new Set(runs.filter((run) => run.status === "running").map((run) => run.routineId))

  // Last execution of each routine: what decides whether a routine that switched itself off
  // still has something to say. The run's chat is where it becomes seen — opening it zeroes
  // the unread count, and the row goes with it.
  const lastRun = new Map<string, (typeof runs)[number]>()
  for (const run of runs) {
    const current = lastRun.get(run.routineId)
    if (!current || run.startedAt > current.startedAt) lastRun.set(run.routineId, run)
  }

  // Results nobody has read: the yellow dot on the button says there is something to read
  // even with the list closed, and the row of the routine says which one.
  const news = unreadByRoutine(routines, runs, unread)
  const hasNews = Object.keys(news).length > 0

  const listed = routines
    .filter((routine) => {
      if (routine.active || running.has(routine.id)) return true
      const run = lastRun.get(routine.id)
      return !!run && run.status !== "running" && (unread[run.sessionId] ?? 0) > 0
    })
    .sort((a, b) => b.createdAt - a.createdAt)

  return (
    <>
      <div className="group/nav relative">
        <SidebarMenuButton
          isActive={active}
          // The chevron is a sibling, not a child of the row: the row follows the
          // wrapper's hover, otherwise it would go dark as soon as the pointer reached it.
          className={cn(
            "group-hover/nav:bg-sidebar-accent group-hover/nav:text-sidebar-accent-foreground",
            listed.length > 0 && "pr-8"
          )}
          onClick={() => {
            // Inside a routine's screen, the button goes back to the list (as the
            // fragments one does) instead of jumping to the conversation.
            if (active && openId) {
              open(null)
              return
            }
            if (active) {
              setView("chat")
              return
            }
            open(null)
            setView("routines")
          }}
        >
          <NavIcon view="routines" />
          {t("routines.title")}
          {hasNews && (
            <>
              <span aria-hidden className="ml-auto size-2 shrink-0 rounded-full bg-amber-400" />
              <span className="sr-only">{t("routines.list.unreadHint")}</span>
            </>
          )}
        </SidebarMenuButton>
        {listed.length > 0 && (
          <SectionToggle
            open={expanded}
            label={expanded ? t("sidebar.collapseList") : t("sidebar.expandList")}
            // Closed, the list would hide a routine firing: the chevron keeps the sign.
            busy={!expanded && listed.some((routine) => running.has(routine.id))}
            onToggle={() =>
              setExpanded((prev) => {
                persistSectionOpen(NAV_SECTION_KEYS.routines, !prev)
                return !prev
              })
            }
          />
        )}
      </div>
      {expanded && listed.length > 0 && (
        <SidebarMenuSub>
          {listed.map((routine) => (
            <NavSubItem
              key={routine.id}
              label={routine.title}
              muted={!routine.active}
              isActive={active && openId === routine.id}
              onClick={() => {
                open(routine.id)
                setView("routines")
              }}
              trailing={
                running.has(routine.id) ? (
                  <Loader2 className="size-3 shrink-0 animate-spin text-primary" />
                ) : news[routine.id] ? (
                  <span className="size-2 shrink-0 rounded-full bg-amber-400" title={t("routines.list.unreadHint")} />
                ) : null
              }
            />
          ))}
        </SidebarMenuSub>
      )}
    </>
  )
}

function MemoriesButton() {
  const { t } = useTranslation()
  const { view, setView } = useWorkspace()
  const active = view === "memories"
  return (
    <SidebarMenuButton isActive={active} onClick={() => setView(active ? "chat" : "memories")}>
      <NavIcon view="memories" />
      {t("sidebar.memories")}
    </SidebarMenuButton>
  )
}

/**
 * Fragments: a page of the app (gallery + each fragment), from both modes. Only the ones
 * the person kept pinned to the sidebar are listed: `pinned.sidebar` means exactly "lives
 * in the sidebar", and a fragment taken out of it was taken out on purpose. The full list
 * is one click away in the gallery — "view all" ends the fold.
 */
function FragmentsButton() {
  const { t } = useTranslation()
  const { view, setView } = useWorkspace()
  const items = useFragmentsStore((s) => s.items)
  const activeId = useFragmentsStore((s) => s.activeId)
  const load = useFragmentsStore((s) => s.load)
  const open = useFragmentsStore((s) => s.open)
  const leave = useFragmentsStore((s) => s.leave)
  const [expanded, setExpanded] = useState(() => loadSectionOpen(NAV_SECTION_KEYS.fragments, false))
  const active = view === "fragments"
  const pinned = items.filter((f) => f.pinned.sidebar)

  // The pinned rows exist before the page is ever opened.
  useEffect(() => {
    void load()
  }, [load])

  return (
    <>
      <div className="group/nav relative">
        <SidebarMenuButton
          isActive={active && !activeId}
          // The chevron is a sibling, not a child of the row: the row follows the
          // wrapper's hover, otherwise it would go dark as soon as the pointer reached it.
          className={cn(
            "group-hover/nav:bg-sidebar-accent group-hover/nav:text-sidebar-accent-foreground",
            pinned.length > 0 && "pr-8"
          )}
          onClick={() => {
            if (active && !activeId) {
              setView("chat")
              return
            }
            leave()
            setView("fragments")
          }}
        >
          <NavIcon view="fragments" />
          {t("fragments.title")}
        </SidebarMenuButton>
        {pinned.length > 0 && (
          <SectionToggle
            open={expanded}
            label={expanded ? t("sidebar.collapseList") : t("sidebar.expandList")}
            onToggle={() =>
              setExpanded((prev) => {
                persistSectionOpen(NAV_SECTION_KEYS.fragments, !prev)
                return !prev
              })
            }
          />
        )}
      </div>
      {expanded && pinned.length > 0 && (
        <SidebarMenuSub>
          {pinned.map((fragment) => (
            <NavSubItem
              key={fragment.id}
              icon={<FragmentIcon name={fragment.icon} className="size-4" />}
              label={fragment.name}
              isActive={active && activeId === fragment.id}
              onClick={() => {
                open(fragment.id)
                setView("fragments")
              }}
              trailing={<ArtifactActivity artifact={{ kind: "fragment", id: fragment.id }} />}
            />
          ))}
          <NavSubItem
            icon={<ArrowRight className="size-4" />}
            label={t("sidebar.fragments.viewAll")}
            muted
            onClick={() => {
              leave()
              setView("fragments")
            }}
          />
        </SidebarMenuSub>
      )}
    </>
  )
}

function McpSkillsButton() {
  const { t } = useTranslation()
  const { view, setView } = useWorkspace()
  const active = view === "tools"
  return (
    <SidebarMenuButton isActive={active} onClick={() => setView(active ? "chat" : "tools")}>
      <NavIcon view="tools" />
      {t("sidebar.tools")}
    </SidebarMenuButton>
  )
}

function UsageButton() {
  const { t } = useTranslation()
  const { view, setView } = useWorkspace()
  const active = view === "analytics"
  return (
    <SidebarMenuButton isActive={active} onClick={() => setView(active ? "chat" : "analytics")}>
      <NavIcon view="analytics" />
      {t("sidebar.usage")}
    </SidebarMenuButton>
  )
}

function LabButton() {
  const { t } = useTranslation()
  const { view, setView } = useWorkspace()
  const load = useLabStore((s) => s.load)
  const subscribe = useLabStore((s) => s.subscribe)
  useEffect(() => {
    void load()
    return subscribe()
  }, [load, subscribe])
  const { mode } = useWorkspace()
  const active = view === "lab"
  // The Lab exists only in chat mode (like Pipeline is code-only).
  if (mode !== "chat") return null
  return (
    <SidebarMenuButton isActive={active} onClick={() => setView(active ? "chat" : "lab")}>
      <NavIcon view="lab" />
      {t("lab.title")}
    </SidebarMenuButton>
  )
}

function ModeTabs() {
  const { t } = useTranslation()
  const { mode, setMode } = useWorkspace()

  return (
    <Tabs value={mode} onValueChange={(v) => setMode(v as WorkspaceMode)}>
      <TabsList className="w-full rounded-xl group-data-horizontal/tabs:h-9">
        <TabsTrigger value="chat" className="flex-1 gap-2 rounded-lg px-2">
          <MessageSquare className="size-4" />
          Chat
        </TabsTrigger>
        <TabsTrigger value="code" className="flex-1 gap-2 rounded-lg px-2">
          <Terminal className="size-4" />
          {t("sidebar.code")}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  )
}

/** Which paired desktop the sidebar below belongs to (none = this one): the drop areas read it. */
const SidebarPeerContext = createContext<string | undefined>(undefined)

/** Area that receives a dragged conversation; it lights up only when dropping
 *  there changes something. */
function DropArea({ target, className, children }: {
  target: SidebarDropTarget
  className?: string
  children: React.ReactNode
}) {
  const peerId = useContext(SidebarPeerContext)
  const { setNodeRef, highlighted } = useSidebarDropTarget(target, peerId)
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "rounded-lg transition-colors duration-150",
        highlighted && "bg-sidebar-accent/60 ring-1 ring-inset ring-primary/40",
        className,
      )}
    >
      {children}
    </div>
  )
}

function AccordionGroup({ label, defaultExpanded = true, action, dropTarget, children }: {
  label: string
  defaultExpanded?: boolean
  action?: React.ReactNode
  /** The whole group (title included, even collapsed) accepts dropped conversations. */
  dropTarget?: SidebarDropTarget
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(defaultExpanded)

  const group = (
    <SidebarGroup>
      <SidebarGroupLabel
        className="flex cursor-pointer items-center gap-2"
        onClick={() => setExpanded((prev) => !prev)}
      >
        <Truncate text={label}>
          <span className="flex-1 truncate">{label}</span>
        </Truncate>
        {action}
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? t("sidebar.collapseList") : t("sidebar.expandList")}
          onClick={(e) => {
            e.stopPropagation()
            setExpanded((prev) => !prev)
          }}
          className={ROW_CONTROL}
        >
          <ChevronDown className={cn("transition-transform", !expanded && "-rotate-90")} />
        </button>
      </SidebarGroupLabel>
      {expanded && <SidebarGroupContent>{children}</SidebarGroupContent>}
    </SidebarGroup>
  )
  return dropTarget ? <DropArea target={dropTarget}>{group}</DropArea> : group
}

function EllipsisMenu({ items, groupClass = "group-hover/menu-item:opacity-100", buttonClassName }: {
  items: MenuItem[]
  groupClass?: string
  buttonClassName?: string
}) {
  const { t } = useTranslation()
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 })
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  // Card near the end of the sidebar: always opening downwards leaked the menu
  // outside the viewport, leaving the items (and sometimes the back button
  // behind it) unclickable. The menu is already mounted in the DOM at this point (the portal
  // renders in the same commit that opens `menuOpen`), so the real height
  // can be measured before deciding the side — without that we would have to open it "blind".
  useLayoutEffect(() => {
    if (!menuOpen || !buttonRef.current) return
    const rect = buttonRef.current.getBoundingClientRect()
    const menuHeight = menuRef.current?.offsetHeight ?? 0
    const spaceBelow = window.innerHeight - rect.bottom
    const spaceAbove = rect.top
    // Prefers opening downwards; it only flips upwards when it does not fit below AND
    // there is more room up there — it avoids trading a small leak for a bigger one.
    const opensUpward = spaceBelow < menuHeight + 4 && spaceAbove > spaceBelow
    const top = opensUpward ? rect.top - menuHeight - 4 : rect.bottom + 4
    // Same idea on the horizontal axis: near the right edge of the window (menu
    // opened in the right panel, for example) the menu cannot leak there.
    const menuWidth = menuRef.current?.offsetWidth ?? 192
    const left = Math.min(rect.left, window.innerWidth - menuWidth - 8)
    setMenuPos({ top: Math.max(4, top), left: Math.max(4, left) })
  }, [menuOpen])

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node) &&
        buttonRef.current &&
        !buttonRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false)
      }
    }
    if (menuOpen) {
      document.addEventListener("mousedown", handleClickOutside)
      return () => document.removeEventListener("mousedown", handleClickOutside)
    }
  }, [menuOpen])

  return (
    <>
      <button
        ref={buttonRef}
        onClick={(e) => {
          e.stopPropagation()
          setMenuOpen((prev) => !prev)
        }}
          className={cn(
            ROW_CONTROL,
            "absolute top-1 right-1",
            "opacity-0 transition-all duration-200",
            groupClass,
            menuOpen && "opacity-100",
            buttonClassName,
          )}
      >
        <Ellipsis />
        <span className="sr-only">{t("sidebar.options")}</span>
      </button>
      {menuOpen && createPortal(
        <div
          ref={menuRef}
          className="fixed z-50 w-48 rounded-lg border bg-popover/70 p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 backdrop-blur-2xl backdrop-saturate-150"
          style={{ top: menuPos.top, left: menuPos.left }}
        >
          {items.map((item, i) => (
            item.separator ? (
              <div key={i} className="my-1 border-t border-foreground/10" />
            ) : (
              <div
                key={i}
                className={cn(
                  "flex min-h-7 cursor-default items-center gap-2 rounded-md px-2 py-1 text-xs outline-hidden select-none hover:bg-foreground/10",
                  item.destructive && "text-red-500 hover:bg-red-500/10",
                )}
                onClick={() => {
                  setMenuOpen(false)
                  item.onSelect()
                }}
              >
                {item.icon}
                {item.label}
              </div>
            )
          ))}
        </div>,
        document.body
      )}
    </>
  )
}

function PromptDialog({ open, onOpenChange, title, initialValue = "", placeholder, onSubmit }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  initialValue?: string
  placeholder?: string
  onSubmit: (value: string) => void
}) {
  const { t } = useTranslation()
  const [value, setValue] = useState(initialValue)

  useEffect(() => {
    if (open) setValue(initialValue)
  }, [open, initialValue])

  const submit = () => {
    const trimmed = value.trim()
    if (trimmed) onSubmit(trimmed)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <Input
          autoFocus
          value={value}
          placeholder={placeholder}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit()
          }}
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button onClick={submit}>{t("common.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function MoveToFolderDialog({ open, onOpenChange, session }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  session: SessionInfo
}) {
  const { t } = useTranslation()
  const folders = useSessionStore((s) => s.folders).filter((f) => f.mode === session.mode && !f.archived)
  const moveToFolder = useSessionStore((s) => s.moveToFolder)
  const createFolder = useSessionStore((s) => s.createFolder)
  const [newName, setNewName] = useState("")

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("sidebar.folder.addToFolder")}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-1">
          {folders.map((folder) => (
            <Button
              key={folder.id}
              variant={session.folderId === folder.id ? "secondary" : "ghost"}
              className="justify-start gap-2"
              onClick={() => {
                moveToFolder(session.id, folder.id)
                onOpenChange(false)
              }}
            >
              <Folder className="size-4" />
              {folder.name}
            </Button>
          ))}
          {session.folderId && (
            <Button
              variant="ghost"
              className="justify-start gap-2 text-muted-foreground"
              onClick={() => {
                moveToFolder(session.id, null)
                onOpenChange(false)
              }}
            >
              <Trash2 className="size-4" />
              {t("sidebar.folder.removeFromCurrent")}
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Input
            value={newName}
            placeholder={t("sidebar.folder.newFolderPlaceholder")}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && newName.trim()) {
                const folder = createFolder(session.mode, newName.trim())
                moveToFolder(session.id, folder.id)
                onOpenChange(false)
              }
            }}
          />
          <Button
            variant="outline"
            disabled={!newName.trim()}
            onClick={() => {
              const folder = createFolder(session.mode, newName.trim())
              moveToFolder(session.id, folder.id)
              onOpenChange(false)
            }}
          >
            {t("sidebar.create")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** localStorage keys of the lists that hang under a nav row (open/closed). */
const NAV_SECTION_KEYS = {
  fragments: "orbit.sidebar.fragments-open",
  routines: "orbit.sidebar.routines-open",
} as const

function loadSectionOpen(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : raw === "true"
  } catch {
    return fallback
  }
}

function persistSectionOpen(key: string, open: boolean) {
  try {
    localStorage.setItem(key, String(open))
  } catch {
    // localStorage unavailable — the choice just does not stick
  }
}

/** localStorage key that stores which folders stay open (id → open). */
const FOLDER_EXPANDED_KEY = "orbit.sidebar.folder-expanded"

function loadExpandedFolders(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(FOLDER_EXPANDED_KEY)
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {}
  } catch {
    return {}
  }
}

function persistExpandedFolder(id: string, expanded: boolean) {
  try {
    const map = loadExpandedFolders()
    map[id] = expanded
    localStorage.setItem(FOLDER_EXPANDED_KEY, JSON.stringify(map))
  } catch {
    // localStorage unavailable — ignores it silently
  }
}

function SessionRow({ session, button: ButtonComponent, buttonClassName, actionButtonClassName, icon: iconProp, statusDot, trailing }: {
  session: SessionInfo
  button: React.ElementType
  buttonClassName?: string
  actionButtonClassName?: string
  /** Icon on the left (default: chat bubble; worker uses Bot, subchat uses
   *  MessagesSquare — the two nested bubbles say "conversation opened from here",
   *  without looking like an agent) */
  icon?: React.ElementType
  /** Session status shown as a dot (orchestration workers) */
  statusDot?: string
  /** Extra node inside the button (e.g. the orchestrator's expand chevron) */
  trailing?: React.ReactNode
}) {
  const { t } = useTranslation()
  // A specialist chat (motion, design, or an agent the person made) wears its own icon; the
  // rest, the chat bubble. The list of agents is subscribed to so the icon appears once it loads.
  useAgents()
  const Icon = iconProp ?? sessionIcon(session) ?? MessageSquare
  const { mode, setMode, setView } = useWorkspace()
  const selectSession = useSessionStore((s) => s.selectSession)
  const activeId = useSessionStore((s) => s.activeIds[mode])
  const unreadCounts = useSessionStore((s) => s.unreadCounts)
  const pendingAsks = useSessionStore((s) => s.pendingAsks)
  // Call in progress in THIS conversation: the phone stays lit on the row, so the
  // person can find their way back without depending on the floating card.
  const inCallHere = useVoiceActivity((s) => s.inCall && s.callSessionId === session.id)
  const togglePin = useSessionStore((s) => s.togglePin)
  const toggleArchive = useSessionStore((s) => s.toggleArchive)
  const renameSession = useSessionStore((s) => s.renameSession)
  const forkSession = useSessionStore((s) => s.forkSession)
  const { selectionMode, selectedIds, toggle, selectRange, enterSelectionMode } = useSelection()

  const isSelected = selectedIds.has(session.id)

  // Questions/permissions awaiting the user's answer: the agent is stopped
  // waiting for input (it is not working) — the status stays "streaming",
  // but the UI must indicate "needs your answer", not an activity spinner.
  const hasPendingAsk = (pendingAsks[session.id]?.length ?? 0) > 0

  const dragData: SessionDragData = {
    kind: "session",
    sessionId: session.id,
    title: session.title,
    icon: Icon,
    movable: !session.parentId && !session.routineId,
  }
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({
    id: session.id,
    data: dragData,
    disabled: selectionMode,
  })

  const [confirmDelete, setConfirmDelete] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [movingToFolder, setMovingToFolder] = useState(false)

  const menuItems: MenuItem[] = [
    {
      icon: session.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />,
      label: session.pinned ? t("sidebar.session.unpin") : t("sidebar.session.pin"),
      onSelect: () => togglePin(session.id),
    },
    {
      icon: <Folder className="size-4" />,
      label: t("sidebar.folder.addToFolder"),
      onSelect: () => setMovingToFolder(true),
    },
    { icon: <Pencil className="size-4" />, label: t("sidebar.session.rename"), onSelect: () => setRenaming(true) },
    {
      icon: <GitFork className="size-4" />,
      label: t("sidebar.session.fork"),
      onSelect: () => {
        void forkSession(session.id).then((fork) => {
          if (!fork) return
          if (fork.mode !== mode) setMode(fork.mode)
          setView("chat")
          void selectSession(fork.mode, fork.id)
        })
      },
    },
    {
      icon: <ExternalLink className="size-4" />,
      label: t("sidebar.session.openBeside"),
      onSelect: () => usePanelStore.getState().openChatTab(session.id, session.title),
    },
    {
      icon: session.archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />,
      label: session.archived ? t("sidebar.session.unarchive") : t("sidebar.session.archive"),
      onSelect: () => toggleArchive(session.id),
    },
    { icon: <CheckSquare className="size-4" />, label: t("sidebar.session.select"), onSelect: () => enterSelectionMode(session.id) },
    { separator: true, icon: <></>, label: "", onSelect: () => {} },
    { icon: <Trash2 className="size-4" />, label: t("sidebar.session.delete"), onSelect: () => setConfirmDelete(true), destructive: true },
  ]

  const handleClick = (e?: React.MouseEvent) => {
    // Shift+click marks the whole stretch from the last marked chat, with or without selection mode.
    if (e?.shiftKey) {
      e.preventDefault()
      selectRange(session.id, activeId)
      return
    }
    if (selectionMode) {
      toggle(session.id)
    } else {
      // Sub-chats (side panel discussion, workers) belong to the parent's
      // session: opening a child cannot switch the sidebar section to the
      // child's mode (a sub-chat of a code session stays in "code").
      const targetMode = session.parentId
        ? (useSessionStore.getState().sessions.find((s) => s.id === session.parentId)?.mode ?? session.mode)
        : session.mode
      if (targetMode !== mode) setMode(targetMode)
      // A fragment's chat belongs to the fragment: opening it opens the fragment (with this
      // conversation in its card). A chat whose fragment is gone opens as a plain chat.
      const owner = session.fragment && !session.parentId
        ? useFragmentsStore.getState().items.find((f) => f.sessionId === session.id)
        : undefined
      if (owner) {
        setView("fragments")
        useFragmentsStore.getState().open(owner.id)
        return
      }
      setView("chat")
      void selectSession(targetMode, session.id)
    }
  }

  return (
    // Dragging: the row disappears, but the space stays — the one that follows the cursor is the
    // ghost of the DragOverlay (session-drag.tsx).
    <div
      ref={setNodeRef}
      data-session-row={session.id}
      // Shift+click must not start a text selection across the rows.
      onMouseDown={(e) => {
        if (e.shiftKey) e.preventDefault()
      }}
      className={cn("group/menu-row relative min-w-0 transition-opacity duration-150", isDragging && "opacity-0")}
    >
      <ButtonComponent
        isActive={activeId === session.id}
        onClick={handleClick}
        {...(!selectionMode ? { ...listeners, ...attributes } : {})}
        className={cn(
          "group-hover/menu-row:bg-sidebar-accent group-hover/menu-row:text-sidebar-accent-foreground",
          "text-xs",
          session.pinned ? "group-hover/menu-row:pr-10" : "group-hover/menu-row:pr-8",
          buttonClassName,
        )}
      >
        
          <Truncate>
              <div className="flex min-w-0 flex-1 items-center gap-2 truncate">
              {selectionMode ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    if (e.shiftKey) selectRange(session.id, activeId)
                    else toggle(session.id)
                  }}
                  className="flex size-4 shrink-0 items-center justify-center rounded border border-sidebar-border hover:bg-sidebar-accent transition-colors"
                >
                  {isSelected && <Check className="size-3 text-primary" />}
                </button>
              ) : inCallHere ? (
                // Call in this conversation: the phone TAKES the place of the chat bubble
                // instead of adding yet another icon to the row.
                <Phone aria-label={t("voice.call.inCall")} className="size-4 shrink-0 text-primary" />
              ) : (
                <Icon className="size-4 shrink-0" />
              )}
              <TooltipProvider delay={600}>
                <Tooltip>
                  <TooltipTrigger render={<span className="truncate" />}>{session.title}</TooltipTrigger>
                  <TooltipContent side="right" align="start" sideOffset={6}>
                    {session.title}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
              {/* Statuses anchored to the right edge of the row. Without the
                  `ml-auto` they followed the title, so a short one left the
                  spinner in the middle of the line. */}
              <div className="ml-auto flex shrink-0 items-center gap-1.5">
                {(statusDot === "submitted" || statusDot === "streaming") && !hasPendingAsk && (
                  <Loader2 className="size-3 shrink-0 animate-spin text-primary" />
                )}
                {hasPendingAsk && (
                  <span className="size-2 shrink-0 rounded-full bg-primary" title={t("sidebar.awaitingInput")} />
                )}
                {statusDot === "error" && (
                  <span className="size-1.5 shrink-0 rounded-full bg-destructive" />
                )}
                {!hasPendingAsk && statusDot !== "submitted" && statusDot !== "streaming" && statusDot !== "error" && unreadCounts[session.id] > 0 && activeId !== session.id && (
                  <span className="size-2 shrink-0 rounded-full bg-primary" />
                )}
                {trailing}
              </div>
            </div>
          </Truncate>
        {session.pinned && <Pin className="!size-3 shrink-0 text-sidebar-foreground/40" />}
      </ButtonComponent>
      <EllipsisMenu
        groupClass="group-hover/menu-row:opacity-100"
        buttonClassName={cn("w-0 overflow-hidden group-hover/menu-row:w-6", actionButtonClassName)}
        items={menuItems}
      />
      <DeleteChatDialog session={session} open={confirmDelete} onOpenChange={setConfirmDelete} />
      <PromptDialog
        open={renaming}
        onOpenChange={setRenaming}
        title={t("sidebar.session.renameTitle")}
        initialValue={session.title}
        onSubmit={(title) => renameSession(session.id, title)}
      />
      {movingToFolder && (
        <MoveToFolderDialog open={movingToFolder} onOpenChange={setMovingToFolder} session={session} />
      )}
    </div>
  )
}

function SessionItem({ session, childSessions = [] }: {
  session: SessionInfo
  childSessions?: SessionInfo[]
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(true)
  const statusMap = useSessionStore((s) => s.status)
  const hasChildren = childSessions.length > 0
  useAgents() // children wear the icon of their agent, which may load after this renders

  return (
    <SidebarMenuItem>
      <SessionRow
        button={SidebarMenuButton}
        session={session}
        statusDot={statusMap[session.id]}
        trailing={
          hasChildren ? (
            <span
              role="button"
              tabIndex={0}
              aria-expanded={expanded}
              aria-label={expanded ? t("sidebar.collapseList") : t("sidebar.expandList")}
              className={ROW_CONTROL}
              onClick={(e) => {
                e.stopPropagation()
                setExpanded((prev) => !prev)
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return
                e.preventDefault()
                e.stopPropagation()
                setExpanded((prev) => !prev)
              }}
            >
              <ChevronDown className={cn("transition-transform", !expanded && "-rotate-90")} />
            </span>
          ) : undefined
        }
      />
      {hasChildren && expanded && (
        <SidebarMenuSub className="mr-0">
          {childSessions.map((child) => (
            <SidebarMenuSubItem key={child.id}>
              <SessionRow
                button={SidebarMenuSubButton}
                actionButtonClassName="top-1"
                session={child}
                icon={sessionIcon(child) ?? (child.orchestration?.role === "worker" ? Bot : MessagesSquare)}
                statusDot={statusMap[child.id]}
              />
            </SidebarMenuSubItem>
          ))}
        </SidebarMenuSub>
      )}
    </SidebarMenuItem>
  )
}

function SessionRowWithChildren({ session, childSessions, hasChildren }: {
  session: SessionInfo
  childSessions: SessionInfo[]
  hasChildren: boolean
}) {
  const { t } = useTranslation()
  const [childExpanded, setChildExpanded] = useState(true)
  const statusMap = useSessionStore((s) => s.status)
  useAgents()

  return (
    <>
      <SessionRow
        button={SidebarMenuSubButton}
        actionButtonClassName="top-1"
        session={session}
        statusDot={statusMap[session.id]}
        trailing={
          hasChildren ? (
            <span
              role="button"
              tabIndex={0}
              aria-expanded={childExpanded}
              aria-label={childExpanded ? t("sidebar.collapseList") : t("sidebar.expandList")}
              className={ROW_CONTROL}
              onClick={(e) => {
                e.stopPropagation()
                setChildExpanded((prev) => !prev)
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return
                e.preventDefault()
                e.stopPropagation()
                setChildExpanded((prev) => !prev)
              }}
            >
              <ChevronDown className={cn("transition-transform", !childExpanded && "-rotate-90")} />
            </span>
          ) : undefined
        }
      />
      {hasChildren && childExpanded && (
        <div className="ml-3 border-l border-sidebar-border pl-2">
          {childSessions.map((child) => (
            <div key={child.id} className="py-0.5">
              <SessionRow
                button={SidebarMenuSubButton}
                actionButtonClassName="top-1"
                session={child}
                icon={sessionIcon(child) ?? (child.orchestration?.role === "worker" ? Bot : MessagesSquare)}
                statusDot={statusMap[child.id]}
              />
            </div>
          ))}
        </div>
      )}
    </>
  )
}

/**
 * ACTIVE folder showing up inside "Archived" only to group its chats
 * that were archived.
 *
 * It is read-only on purpose: reusing FolderItem would make the folder expand
 * together with the one in "Folders" (the state is stored by folder.id) and would offer
 * renaming/archiving/deleting the real folder from here.
 *
 * No mirror folder is created in the storage: the chat keeps the folderId,
 * so it comes back on its own to the place when unarchived, and when the original folder
 * is archived the chats join it without duplicating the name.
 */
function ArchivedFolderGroup({ folder, sessions }: {
  folder: FolderInfo
  sessions: SessionInfo[]
}) {
  const [expanded, setExpanded] = useState(false)
  if (sessions.length === 0) return null
  return (
    <DropArea target={{ type: "archived", folderId: folder.id }}>
      <SidebarMenuItem>
        <SidebarMenuButton
          className="text-sidebar-foreground/70"
          onClick={() => setExpanded((v) => !v)}
        >
          <Folder className="size-4 shrink-0" />
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
            <Truncate text={folder.name}>
              <span className="truncate">{folder.name}</span>
            </Truncate>
            <span className="shrink-0 text-[10px] text-sidebar-foreground/40">{sessions.length}</span>
            <ChevronDown className={cn("size-3 shrink-0 transition-transform", !expanded && "-rotate-90")} />
          </div>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {expanded && (
        <div className="ml-3 border-l border-sidebar-border pl-1">
          {sessions.map((session) => (
            <SessionItem key={session.id} session={session} />
          ))}
        </div>
      )}
    </DropArea>
  )
}

function FolderItem({ folder, sessions, childrenByParent = {} }: {
  folder: FolderInfo
  sessions: SessionInfo[]
  childrenByParent?: Record<string, SessionInfo[]>
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(() => loadExpandedFolders()[folder.id] ?? false)
  const { mode, setFolders, setView } = useWorkspace()
  const renameFolder = useSessionStore((s) => s.renameFolder)
  const toggleFolderPin = useSessionStore((s) => s.toggleFolderPin)
  const toggleFolderArchive = useSessionStore((s) => s.toggleFolderArchive)
  const deleteFolder = useSessionStore((s) => s.deleteFolder)
  const { selectionMode, selectedFolderIds, toggleFolder, enterSelectionMode } = useSelection()

  const [confirmDelete, setConfirmDelete] = useState(false)
  const [renaming, setRenaming] = useState(false)

  const isSelected = selectedFolderIds.has(folder.id)

  const handleClick = (e: React.MouseEvent) => {
    if (selectionMode) {
      e.stopPropagation()
      toggleFolder(folder.id)
} else {
      setExpanded((prev) => {
        const next = !prev
        persistExpandedFolder(folder.id, next)
        return next
      })
    }
  }

  return (
    <SidebarMenuItem>
      <DropArea target={{ type: "folder", folderId: folder.id, archived: !!folder.archived }}>
      <div className="group/menu-row relative min-w-0">
        <SidebarMenuButton
          className={cn(
            "group-hover/menu-row:bg-sidebar-accent group-hover/menu-row:text-sidebar-accent-foreground",
            "text-xs",
            folder.pinned ? "group-hover/menu-row:pr-14" : "group-hover/menu-row:pr-12",
          )}
          onClick={handleClick}
        >
          {selectionMode ? (
            <button
              onClick={(e) => {
                e.stopPropagation()
                toggleFolder(folder.id)
              }}
              className="flex size-4 items-center justify-center rounded border border-sidebar-border bg-background shrink-0 hover:bg-sidebar-accent transition-colors"
              aria-label={isSelected ? t("sidebar.folder.unmark") : t("sidebar.folder.mark")}
            >
              {isSelected ? <Check className="size-3 text-primary" /> : <Square className="size-3 text-sidebar-foreground/40" />}
            </button>
          ) : (
            <Folder className="size-4 shrink-0" />
          )}
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
            <Truncate text={folder.name}>
              <span className="truncate">{folder.name}</span>
            </Truncate>
            {!selectionMode && <ChevronDown className={cn("size-3 shrink-0 transition-transform", !expanded && "-rotate-90")} />}
          </div>
          {folder.pinned && <Pin className="!size-3 shrink-0 text-sidebar-foreground/40" />}
        </SidebarMenuButton>

        {!selectionMode && !folder.archived && (
          <button
            onClick={(e) => {
              e.stopPropagation()
              // New chat in the folder: goes back to the conversation screen
              // (the "+" is also clickable outside the chat, e.g. on the Pipeline
              // page) and the session is only created when the 1st message is sent.
              setView("chat")
              const store = useSessionStore.getState()
              // The folders come from the FOLDER ITSELF (its most recent chat or the
              // project the automatic map still points to). Reading the workspace
              // here made the "+" of an empty folder inherit the repository of the
              // last opened chat — another project.
              const workspaceFolders = store.folderWorkspace(folder.id)
              if (workspaceFolders) setFolders(workspaceFolders)
              void store.selectSession(mode, null)
              store.setPendingFolder(folder.id)
            }}
            className={cn(ROW_CONTROL, "absolute top-1 right-8 w-0 overflow-hidden transition-all duration-200 group-hover/menu-row:w-6")}
          >
            <Plus />
            <span className="sr-only">{t("sidebar.folder.add")}</span>
          </button>
        )}

        <EllipsisMenu
          groupClass="group-hover/menu-row:opacity-100"
          buttonClassName="w-0 overflow-hidden group-hover/menu-row:w-6"
          items={[
            { icon: <Pencil className="size-4" />, label: t("sidebar.session.rename"), onSelect: () => setRenaming(true) },
            {
              icon: folder.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />,
              label: folder.pinned ? t("sidebar.session.unpin") : t("sidebar.session.pin"),
              onSelect: () => toggleFolderPin(folder.id),
            },
            {
              icon: folder.archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />,
              label: folder.archived ? t("sidebar.folder.unarchive") : t("sidebar.folder.archive"),
              onSelect: () => toggleFolderArchive(folder.id),
            },
            { icon: <Trash2 className="size-4" />, label: t("sidebar.folder.remove"), onSelect: () => setConfirmDelete(true) },
            selectionMode
              ? null
              : { icon: <CheckSquare className="size-4" />, label: t("sidebar.session.select"), onSelect: () => enterSelectionMode(undefined, folder.id) },
          ].filter(Boolean) as MenuItem[]}
        />
      </div>

      {expanded && sessions.length > 0 && (
        <SidebarMenuSub className="mr-0">
          {sessions.map((session) => {
            const childSessions = childrenByParent[session.id]
            const hasChildren = childSessions?.length > 0
            return (
              <SidebarMenuSubItem key={session.id}>
                <SessionRowWithChildren
                  session={session}
                  childSessions={childSessions ?? []}
                  hasChildren={hasChildren}
                />
              </SidebarMenuSubItem>
            )
          })}
        </SidebarMenuSub>
      )}
      </DropArea>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("sidebar.folder.deleteTitle")}
        description={t("sidebar.folder.deleteDescription", { name: folder.name })}
        confirmLabel={t("sidebar.folder.remove")}
        destructive
        onConfirm={() => deleteFolder(folder.id)}
      />
      <PromptDialog
        open={renaming}
        onOpenChange={setRenaming}
        title={t("sidebar.folder.rename")}
        initialValue={folder.name}
        onSubmit={(name) => renameFolder(folder.id, name)}
      />
    </SidebarMenuItem>
  )
}

/** Action icon in the header of a sidebar group (organize, new folder). Same
 *  control as every other row button — see ROW_CONTROL. */
const GROUP_ACTION_CLASS = ROW_CONTROL

function ChatHistory() {
  const { t } = useTranslation()
  const { mode } = useWorkspace()
  const sessions = useSessionStore((s) => s.sessions)
  const folders = useSessionStore((s) => s.folders)
  const createFolder = useSessionStore((s) => s.createFolder)
  const organizeSidebar = useSessionStore((s) => s.organizeSidebar)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const { selectionMode, selectedIds, selectedFolderIds, exitSelectionMode } = useSelection()
  const deleteSessions = useSessionStore((s) => s.deleteSessions)
  const deleteFolder = useSessionStore((s) => s.deleteFolder)

  const totalSelected = selectedIds.size + selectedFolderIds.size
  // During the drag, "Pinned" and "Archived" appear even when empty to
  // serve as a destination.
  const draggingSession = !!useDraggedMovableSession()

  const handleBulkDelete = async () => {
    if (selectedIds.size > 0) {
      await deleteSessions(Array.from(selectedIds))
    }
    if (selectedFolderIds.size > 0) {
      for (const id of selectedFolderIds) {
        deleteFolder(id)
      }
    }
    exitSelectionMode()
  }

  // Position of a chat in the sidebar = activity of its block: its own or the one of the
  // most recent nested sub-chat/worker (sessionActivityMap). Touching a
  // side conversation raises the parent along with it — the order does not depend only on the
  // main chat.
  const activity = useMemo(() => sessionActivityMap(sessions), [sessions])
  const activityOf = (session: SessionInfo) => activity.get(session.id) ?? session.updatedAt

  // Routine chats do not enter the sidebar at all: a run lives on the routine
  // screen, and every firing would pile another chat into the recent list.
  const modeSessions = useMemo(
    () =>
      sessions
        // A fragment's own chat belongs to the fragment (its conversation card); it only shows
        // here as a subchat of the chat it was born in.
        .filter((s) => s.mode === mode && !s.routineId && !s.overlay && !isEmbeddedArtifactChat(s))
        .sort((a, b) => (activity.get(b.id) ?? b.updatedAt) - (activity.get(a.id) ?? a.updatedAt)),
    [sessions, mode, activity],
  )
  // Workers are grouped under the orchestrator (regardless of the worker's mode)
  const childrenByParent = useMemo(() => {
    const map: Record<string, SessionInfo[]> = {}
    for (const s of sessions) {
      if (s.parentId && !s.archived) (map[s.parentId] ??= []).push(s)
    }
    for (const children of Object.values(map)) children.sort((a, b) => b.updatedAt - a.updatedAt)
    return map
  }, [sessions])
  const active = modeSessions.filter((s) => !s.archived && !s.parentId)
  const archivedSessions = modeSessions.filter((s) => s.archived && !s.parentId)
  const modeFolders = folders.filter((f) => f.mode === mode)
  const activeFolders = modeFolders.filter((f) => !f.archived)
  const archivedFolders = modeFolders.filter((f) => f.archived)
  const archivedFolderIds = useMemo(() => new Set(archivedFolders.map((f) => f.id)), [archivedFolders])
  const folderActivity = (folderId: string) => active
    .filter((s) => s.folderId === folderId)
    .reduce((latest, s) => Math.max(latest, activityOf(s)), 0)
  const sortedFolders = [...activeFolders].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return folderActivity(b.id) - folderActivity(a.id)
  })
  const sortedArchivedFolders = [...archivedFolders].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return b.createdAt - a.createdAt
  })
  const rootSessions = active
    // Only active folders "hold" chats at the root: a chat unarchived inside
    // an archived folder falls into the recent ones (the folder stays archived)
    .filter((s) => !s.folderId || !activeFolders.some((f) => f.id === s.folderId))
    .sort((a, b) => activityOf(b) - activityOf(a))
  // Loose archived ones: those of an ARCHIVED folder appear inside it; those of an
  // ACTIVE folder get a grouping by name right below — before they fell loose here
  // and lost the reference of the folder they belong to.
  const archivedInActiveFolders = archivedSessions.filter(
    (s) => s.folderId != null && !archivedFolderIds.has(s.folderId),
  )
  const activeFoldersWithArchived = activeFolders
    .filter((f) => archivedInActiveFolders.some((s) => s.folderId === f.id))
    .sort((a, b) => a.name.localeCompare(b.name))
  const archived = archivedSessions.filter((s) => !s.folderId)
  const pinned = rootSessions.filter((s) => s.pinned)
  const recent = rootSessions.filter((s) => !s.pinned)

  return (
    <>
      {selectionMode && totalSelected > 0 && (
        <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={exitSelectionMode}
              className="flex size-4 items-center justify-center rounded hover:bg-sidebar-foreground/10 transition-colors"
              aria-label={t("sidebar.selection.exit")}
            >
              <X className="size-3" />
            </button>
            <span className="text-xs font-medium text-sidebar-foreground">
              {t("sidebar.selection.selectedCount", { count: totalSelected })}
            </span>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={handleBulkDelete} className="text-red-500 hover:text-red-400 hover:bg-red-500/10" aria-label={t("sidebar.selection.deleteSelected")}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      )}

      <AccordionGroup
        label={t("sidebar.groups.folders")}
        action={
          !selectionMode && (
            <TooltipProvider delay={300}>
              <div className="flex items-center gap-1">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={t("sidebar.folder.organize")}
                        onClick={(e) => {
                          e.stopPropagation()
                          organizeSidebar()
                        }}
                        className={GROUP_ACTION_CLASS}
                      />
                    }
                  >
                    <Wand2 className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="top">{t("sidebar.folder.organize")}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={t("sidebar.folder.newFolderTitle")}
                        onClick={(e) => {
                          e.stopPropagation()
                          setCreatingFolder(true)
                        }}
                        className={GROUP_ACTION_CLASS}
                      />
                    }
                  >
                    <FolderPlus className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="top">{t("sidebar.folder.newFolderTitle")}</TooltipContent>
                </Tooltip>
              </div>
            </TooltipProvider>
          )
        }
      >
        <SidebarMenu>
          {sortedFolders.map((folder) => (
            <FolderItem
              key={folder.id}
              folder={folder}
              sessions={active.filter((s) => s.folderId === folder.id)}
              childrenByParent={childrenByParent}
            />
          ))}
          {sortedFolders.length === 0 && (
            <div className="px-3 py-1 text-xs text-sidebar-foreground/50">{t("sidebar.folder.none")}</div>
          )}
        </SidebarMenu>
      </AccordionGroup>

      {(pinned.length > 0 || draggingSession) && (
        <AccordionGroup label={t("sidebar.groups.pinned")} dropTarget={{ type: "pinned" }}>
          <SidebarMenu>
            {pinned.map((session) => (
              <SessionItem key={session.id} session={session} childSessions={childrenByParent[session.id]} />
            ))}
            {pinned.length === 0 && (
              <div className="mx-2 rounded-md border border-dashed border-sidebar-border px-2 py-1.5 text-xs text-sidebar-foreground/50">
                {t("sidebar.groups.dropToPin")}
              </div>
            )}
          </SidebarMenu>
        </AccordionGroup>
      )}

      <AccordionGroup label={t("sidebar.groups.chats")} dropTarget={{ type: "chats" }}>
        <SidebarMenu>
          <RunningElsewhere />
          {recent.map((session) => (
            <SessionItem key={session.id} session={session} childSessions={childrenByParent[session.id]} />
          ))}
          {recent.length === 0 && (
            <div className="px-3 py-1 text-xs text-sidebar-foreground/50">{t("sidebar.groups.noChats")}</div>
          )}
        </SidebarMenu>
      </AccordionGroup>

      {(archived.length > 0 ||
        sortedArchivedFolders.length > 0 ||
        activeFoldersWithArchived.length > 0 ||
        draggingSession) && (
        <AccordionGroup label={t("sidebar.groups.archived")} defaultExpanded={false} dropTarget={{ type: "archived" }}>
          <SidebarMenu>
            {sortedArchivedFolders.map((folder) => (
              <FolderItem
                key={folder.id}
                folder={folder}
                sessions={archivedSessions.filter((s) => s.folderId === folder.id)}
                childrenByParent={childrenByParent}
              />
            ))}
            {activeFoldersWithArchived.map((folder) => (
              <ArchivedFolderGroup
                key={`arch:${folder.id}`}
                folder={folder}
                sessions={archivedInActiveFolders.filter((s) => s.folderId === folder.id)}
              />
            ))}
            {archived.map((session) => (
              <SessionItem key={session.id} session={session} />
            ))}
          </SidebarMenu>
        </AccordionGroup>
      )}

      <NewFolderDialog
        open={creatingFolder}
        onOpenChange={setCreatingFolder}
        mode={mode}
        onCreate={(name, workspace) => createFolder(mode, name, workspace)}
      />
    </>
  )
}

function AccountDropdown({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { t } = useTranslation()
  const { theme, setTheme } = useTheme()
  const [themeOpen, setThemeOpen] = useState(false)
  const themeTimeoutRef = useRef<ReturnType<typeof setTimeout>>()

  const openTheme = () => {
    clearTimeout(themeTimeoutRef.current)
    setThemeOpen(true)
  }

  const closeTheme = () => {
    themeTimeoutRef.current = setTimeout(() => setThemeOpen(false), 100)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex w-full items-center justify-between gap-2 rounded-md p-2 text-left text-xs hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
          <Truncate>
              <div className="flex flex-col truncate">
            
                <Truncate>
                    <span className="truncate font-medium">Orbit</span>
                </Truncate>
              <a
                href="https://fragmentslabs.com"
                target="_blank"
                rel="noreferrer"
                className="truncate text-sidebar-foreground/60 hover:text-sidebar-foreground hover:underline"
                onClick={(event) => event.stopPropagation()}
              >
                {t("sidebar.account.byFragmentsLabs")}
            </a>
          </div>
          </Truncate>
        <SlidersHorizontal className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        sideOffset={8}
        className="w-56"
      >
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={onOpenSettings}>
            <Settings className="size-4" />
            {t("sidebar.account.settings")}
          </DropdownMenuItem>
          <DropdownMenuSub open={themeOpen} onOpenChange={setThemeOpen}>
            <DropdownMenuSubTrigger
              onMouseEnter={openTheme}
              onMouseLeave={closeTheme}
            >
              <Sun className="size-4" />
              {t("sidebar.account.changeTheme")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent
              onMouseEnter={openTheme}
              onMouseLeave={closeTheme}
            >
              <DropdownMenuItem onClick={() => setTheme("light")}>
                <Sun className="size-4" />
                {t("sidebar.account.light")}
                {theme === "light" && <span className="ml-auto text-xs">✓</span>}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setTheme("dark")}>
                <Moon className="size-4" />
                {t("sidebar.account.dark")}
                {theme === "dark" && <span className="ml-auto text-xs">✓</span>}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setTheme("system")}>
                <Monitor className="size-4" />
                {t("sidebar.account.system")}
                {theme === "system" && <span className="ml-auto text-xs">✓</span>}
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => window.open(KO_FI_URL, "_blank")}>
          <Heart className="size-4 text-rose-400" />
          {t("sidebar.account.support")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// ─── Another desktop in the sidebar ─────────────────────────────────────────
//
// The same list the person sees at home — folders with their chats nested under
// them, pinned, recent, archived, sub-chats under their parent — read from the
// paired desktop. The rows act on THAT machine (rename, pin, archive, move,
// delete) when it granted full control; otherwise they only open.

function RemoteNewChatButton({ peerId }: { peerId: string }) {
  const { t } = useTranslation()
  const { mode, setView } = useWorkspace()
  const goHome = usePeersStore((s) => s.goHome)
  return (
    <Button
      variant="outline"
      className="h-8 w-full justify-start gap-2 p-2 text-xs hover:bg-sidebar-accent hover:text-sidebar-accent-foreground [&_svg:not([class*='size-'])]:size-4"
      onClick={() => {
        setView("chat")
        goHome(peerId)
      }}
    >
      <Plus className="size-4" />
      {mode === "chat" ? t("sidebar.newChat") : t("sidebar.newSession")}
    </Button>
  )
}

function RemoteMoveToFolderDialog({ peerId, open, onOpenChange, session }: {
  peerId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  session: SessionInfo
}) {
  const { t } = useTranslation()
  const request = useRemoteRequest(peerId)
  const folders = (usePeersStore((s) => s.foldersByPeer[peerId] ?? EMPTY_LIST) as FolderInfo[]).filter(
    (f) => f.mode === session.mode && !f.archived,
  )
  const [newName, setNewName] = useState("")
  const move = (folderId: string | null) => {
    void request({ type: "sessions:move-folder", sessionId: remoteIdOf(session.id), folderId })
    onOpenChange(false)
  }
  const createAndMove = async () => {
    const name = newName.trim()
    if (!name) return
    const folder = await request<FolderInfo>({ type: "folders:create", mode: session.mode, name })
    if (folder?.id) move(folder.id)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("sidebar.folder.addToFolder")}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-1">
          {folders.map((folder) => (
            <Button
              key={folder.id}
              variant={session.folderId === folder.id ? "secondary" : "ghost"}
              className="justify-start gap-2"
              onClick={() => move(folder.id)}
            >
              <Folder className="size-4" />
              {folder.name}
            </Button>
          ))}
          {session.folderId && (
            <Button variant="ghost" className="justify-start gap-2 text-muted-foreground" onClick={() => move(null)}>
              <Trash2 className="size-4" />
              {t("sidebar.folder.removeFromCurrent")}
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Input
            value={newName}
            placeholder={t("sidebar.folder.newFolderPlaceholder")}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void createAndMove()
            }}
          />
          <Button variant="outline" disabled={!newName.trim()} onClick={() => void createAndMove()}>
            {t("sidebar.create")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function RemoteSessionRow({ peerId, session, button: ButtonComponent, buttonClassName, actionButtonClassName, icon: iconProp, trailing }: {
  peerId: string
  session: SessionInfo
  button: React.ElementType
  buttonClassName?: string
  actionButtonClassName?: string
  icon?: React.ElementType
  trailing?: React.ReactNode
}) {
  const { t } = useTranslation()
  useAgents()
  const Icon = iconProp ?? sessionIcon(session) ?? MessageSquare
  const { mode, setMode, setView } = useWorkspace()
  const { canAct, togglePin, toggleArchive, rename, remove } = useRemoteSessionActions(peerId, session)
  const openSession = usePeersStore((s) => s.openSession)
  const activeId = usePeersStore((s) => s.activeByPeer[peerId] ?? null)
  const status = usePeersStore((s) => s.statuses[session.id])
  const waiting = usePeersStore((s) => !!s.snapshot?.running.find((r) => r.sessionId === session.id)?.waiting)
  // News nobody read on either machine: the same mark the other desktop shows (shared read state).
  const unread = usePeersStore((s) => (s.unreadByPeer[peerId] ?? EMPTY_LIST).includes(session.id))
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [movingToFolder, setMovingToFolder] = useState(false)
  const running = isRemoteRunning(status)
  const { selectionMode, selectedIds, toggle, enterSelectionMode } = useSelection()
  const isSelected = selectedIds.has(session.id)
  const dragData: SessionDragData = {
    kind: "session",
    sessionId: session.id,
    title: session.title,
    icon: Icon,
    movable: canAct && !session.parentId && !session.routineId,
    peerId,
  }
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: session.id, data: dragData, disabled: selectionMode || !canAct })

  const menuItems: MenuItem[] = [
    {
      icon: session.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />,
      label: session.pinned ? t("sidebar.session.unpin") : t("sidebar.session.pin"),
      onSelect: togglePin,
    },
    { icon: <Folder className="size-4" />, label: t("sidebar.folder.addToFolder"), onSelect: () => setMovingToFolder(true) },
    { icon: <Pencil className="size-4" />, label: t("sidebar.session.rename"), onSelect: () => setRenaming(true) },
    {
      icon: <GitFork className="size-4" />,
      label: t("sidebar.session.fork"),
      onSelect: () => {
        void forkRemoteSession(session.id)
          .then((fork) => {
            if (!fork) return
            if (fork.mode !== mode) setMode(fork.mode)
            setView("chat")
          })
          .catch(() => {})
      },
    },
    {
      icon: session.archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />,
      label: session.archived ? t("sidebar.session.unarchive") : t("sidebar.session.archive"),
      onSelect: toggleArchive,
    },
    { icon: <CheckSquare className="size-4" />, label: t("sidebar.session.select"), onSelect: () => enterSelectionMode(session.id) },
    { separator: true, icon: <></>, label: "", onSelect: () => {} },
    { icon: <Trash2 className="size-4" />, label: t("sidebar.session.delete"), onSelect: () => setConfirmDelete(true), destructive: true },
  ]

  const handleClick = () => {
    if (selectionMode) {
      toggle(session.id)
      return
    }
    // Sub-chats belong to their parent's section: opening one cannot flip the sidebar mode.
    if (!session.parentId && session.mode !== mode) setMode(session.mode)
    setView("chat")
    openSession(session.id)
  }

  return (
    <div ref={setNodeRef} className={cn("group/menu-row relative min-w-0 transition-opacity duration-150", isDragging && "opacity-0")}>
      <ButtonComponent
        isActive={activeId === session.id}
        onClick={handleClick}
        {...(!selectionMode && canAct ? { ...listeners, ...attributes } : {})}
        className={cn(
          "group-hover/menu-row:bg-sidebar-accent group-hover/menu-row:text-sidebar-accent-foreground",
          "text-xs",
          canAct && (session.pinned ? "group-hover/menu-row:pr-10" : "group-hover/menu-row:pr-8"),
          buttonClassName,
        )}
      >
        <Truncate>
          <div className="flex min-w-0 flex-1 items-center gap-2 truncate">
            {selectionMode ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  toggle(session.id)
                }}
                className="flex size-4 shrink-0 items-center justify-center rounded border border-sidebar-border transition-colors hover:bg-sidebar-accent"
              >
                {isSelected && <Check className="size-3 text-primary" />}
              </button>
            ) : (
              <Icon className="size-4 shrink-0" />
            )}
            <span className="truncate">{session.title}</span>
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              {running && !waiting && <Loader2 className="size-3 shrink-0 animate-spin text-primary" />}
              {waiting && <span className="size-2 shrink-0 rounded-full bg-primary" title={t("sidebar.awaitingInput")} />}
              {unread && !running && !waiting && activeId !== session.id && (
                <span className="size-2 shrink-0 rounded-full bg-amber-400" title={t("peers.remote.unread")} />
              )}
              {trailing}
            </div>
          </div>
        </Truncate>
        {session.pinned && <Pin className="!size-3 shrink-0 text-sidebar-foreground/40" />}
      </ButtonComponent>
      {canAct && (
        <>
          <EllipsisMenu
            groupClass="group-hover/menu-row:opacity-100"
            buttonClassName={cn("w-0 overflow-hidden group-hover/menu-row:w-6", actionButtonClassName)}
            items={menuItems}
          />
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={t("sidebar.session.deleteTitle")}
            description={t("sidebar.session.deleteDescription", { title: session.title || "…" })}
            confirmLabel={t("sidebar.session.confirmDelete")}
            destructive
            onConfirm={remove}
          />
          <PromptDialog
            open={renaming}
            onOpenChange={setRenaming}
            title={t("sidebar.session.renameTitle")}
            initialValue={session.title}
            onSubmit={rename}
          />
          {movingToFolder && (
            <RemoteMoveToFolderDialog peerId={peerId} open={movingToFolder} onOpenChange={setMovingToFolder} session={session} />
          )}
        </>
      )}
    </div>
  )
}

/** A chat and the sub-chats/workers hanging from it. `nested` = inside a folder. */
function RemoteSessionNode({ peerId, session, childSessions = [], nested = false }: {
  peerId: string
  session: SessionInfo
  childSessions?: SessionInfo[]
  nested?: boolean
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(true)
  const hasChildren = childSessions.length > 0
  useAgents()
  const Button_ = nested ? SidebarMenuSubButton : SidebarMenuButton
  const toggle = hasChildren ? (
    <span
      role="button"
      tabIndex={0}
      aria-expanded={expanded}
      aria-label={expanded ? t("sidebar.collapseList") : t("sidebar.expandList")}
      className={ROW_CONTROL}
      onClick={(e) => {
        e.stopPropagation()
        setExpanded((prev) => !prev)
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return
        e.preventDefault()
        e.stopPropagation()
        setExpanded((prev) => !prev)
      }}
    >
      <ChevronDown className={cn("transition-transform", !expanded && "-rotate-90")} />
    </span>
  ) : undefined
  const row = (
    <RemoteSessionRow
      peerId={peerId}
      session={session}
      button={Button_}
      actionButtonClassName={nested ? "top-1" : undefined}
      trailing={toggle}
    />
  )
  const childRows = childSessions.map((child) => (
    <RemoteSessionRow
      key={child.id}
      peerId={peerId}
      session={child}
      button={SidebarMenuSubButton}
      actionButtonClassName="top-1"
      icon={sessionIcon(child) ?? (child.orchestration?.role === "worker" ? Bot : MessagesSquare)}
    />
  ))
  if (nested) {
    return (
      <SidebarMenuSubItem>
        {row}
        {hasChildren && expanded && (
          <div className="ml-3 border-l border-sidebar-border pl-2">
            {childRows.map((child, i) => (
              <div key={childSessions[i].id} className="py-0.5">{child}</div>
            ))}
          </div>
        )}
      </SidebarMenuSubItem>
    )
  }
  return (
    <SidebarMenuItem>
      {row}
      {hasChildren && expanded && (
        <SidebarMenuSub className="mr-0">
          {childRows.map((child, i) => (
            <SidebarMenuSubItem key={childSessions[i].id}>{child}</SidebarMenuSubItem>
          ))}
        </SidebarMenuSub>
      )}
    </SidebarMenuItem>
  )
}

function RemoteFolderItem({ peerId, folder, sessions, childrenByParent }: {
  peerId: string
  folder: FolderInfo
  sessions: SessionInfo[]
  childrenByParent: Record<string, SessionInfo[]>
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(() => loadExpandedFolders()[folder.id] ?? false)
  const { setView } = useWorkspace()
  const request = useRemoteRequest(peerId)
  const goHome = usePeersStore((s) => s.goHome)
  const canAct = usePeersStore((s) => {
    const peer = s.snapshot?.peers.find((p) => p.peerId === peerId)
    return peer?.grants.control === true && !!peer.online
  })
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const { selectionMode, selectedFolderIds, toggleFolder, enterSelectionMode } = useSelection()
  // `useShallow`: the selector builds a new array on every read, which a bare zustand selector
  // treats as a changed snapshot and re-renders forever.
  const folderChats = usePeersStore(
    useShallow((s) =>
      (s.sessionsByPeer[peerId] ?? EMPTY_LIST).filter((x) => x.folderId === folder.id && !!x.archived === !!folder.archived).map((x) => x.id),
    ),
  )
  const chatIds = useMemo(() => folderChats, [folderChats.join("|")]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <SidebarMenuItem>
      <DropArea target={{ type: "folder", folderId: folder.id, archived: !!folder.archived }}>
      <div className="group/menu-row relative min-w-0">
        <SidebarMenuButton
          className={cn(
            "group-hover/menu-row:bg-sidebar-accent group-hover/menu-row:text-sidebar-accent-foreground",
            "text-xs",
            canAct && (folder.pinned ? "group-hover/menu-row:pr-14" : "group-hover/menu-row:pr-12"),
          )}
          onClick={() => {
            if (selectionMode) {
              toggleFolder(folder.id, chatIds)
              return
            }
            setExpanded((prev) => {
              persistExpandedFolder(folder.id, !prev)
              return !prev
            })
          }}
        >
          {selectionMode ? (
            <span className="flex size-4 shrink-0 items-center justify-center rounded border border-sidebar-border">
              {selectedFolderIds.has(folder.id) && <Check className="size-3 text-primary" />}
            </span>
          ) : (
            <Folder className="size-4 shrink-0" />
          )}
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
            <Truncate text={folder.name}>
              <span className="truncate">{folder.name}</span>
            </Truncate>
            <ChevronDown className={cn("size-3 shrink-0 transition-transform", !expanded && "-rotate-90")} />
          </div>
          {folder.pinned && <Pin className="!size-3 shrink-0 text-sidebar-foreground/40" />}
        </SidebarMenuButton>

        {canAct && !folder.archived && (
          <button
            onClick={(e) => {
              e.stopPropagation()
              setView("chat")
              goHome(peerId, folder.id)
            }}
            className={cn(ROW_CONTROL, "absolute top-1 right-8 w-0 overflow-hidden transition-all duration-200 group-hover/menu-row:w-6")}
          >
            <Plus />
            <span className="sr-only">{t("sidebar.folder.add")}</span>
          </button>
        )}

        {canAct && (
          <EllipsisMenu
            groupClass="group-hover/menu-row:opacity-100"
            buttonClassName="w-0 overflow-hidden group-hover/menu-row:w-6"
            items={[
              { icon: <Pencil className="size-4" />, label: t("sidebar.session.rename"), onSelect: () => setRenaming(true) },
              {
                icon: folder.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />,
                label: folder.pinned ? t("sidebar.session.unpin") : t("sidebar.session.pin"),
                onSelect: () => void request({ type: "folders:pin", folderId: folder.id, pinned: !folder.pinned }),
              },
              {
                icon: folder.archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />,
                label: folder.archived ? t("sidebar.folder.unarchive") : t("sidebar.folder.archive"),
                onSelect: () => void request({ type: "folders:archive", folderId: folder.id, archived: !folder.archived }),
              },
              { icon: <CheckSquare className="size-4" />, label: t("sidebar.session.select"), onSelect: () => enterSelectionMode(undefined, folder.id, chatIds) },
              { icon: <Trash2 className="size-4" />, label: t("sidebar.folder.remove"), onSelect: () => setConfirmDelete(true) },
            ]}
          />
        )}
      </div>

      {expanded && sessions.length > 0 && (
        <SidebarMenuSub className="mr-0">
          {sessions.map((session) => (
            <RemoteSessionNode key={session.id} peerId={peerId} session={session} childSessions={childrenByParent[session.id]} nested />
          ))}
        </SidebarMenuSub>
      )}
      </DropArea>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("sidebar.folder.deleteTitle")}
        description={t("sidebar.folder.deleteDescription", { name: folder.name })}
        confirmLabel={t("sidebar.folder.remove")}
        destructive
        onConfirm={() => void request({ type: "folders:delete", folderId: folder.id })}
      />
      <PromptDialog
        open={renaming}
        onOpenChange={setRenaming}
        title={t("sidebar.folder.rename")}
        initialValue={folder.name}
        onSubmit={(name) => void request({ type: "folders:rename", folderId: folder.id, name })}
      />
    </SidebarMenuItem>
  )
}

/** An ACTIVE folder inside "Archived", only to group the chats archived out of it. */
function RemoteArchivedFolderGroup({ peerId, folder, sessions }: { peerId: string; folder: FolderInfo; sessions: SessionInfo[] }) {
  const [expanded, setExpanded] = useState(false)
  if (sessions.length === 0) return null
  return (
    <DropArea target={{ type: "archived", folderId: folder.id }}>
      <SidebarMenuItem>
        <SidebarMenuButton className="text-sidebar-foreground/70" onClick={() => setExpanded((v) => !v)}>
          <Folder className="size-4 shrink-0" />
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
            <Truncate text={folder.name}>
              <span className="truncate">{folder.name}</span>
            </Truncate>
            <span className="shrink-0 text-[10px] text-sidebar-foreground/40">{sessions.length}</span>
            <ChevronDown className={cn("size-3 shrink-0 transition-transform", !expanded && "-rotate-90")} />
          </div>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {expanded && (
        <div className="ml-3 border-l border-sidebar-border pl-1">
          {sessions.map((session) => (
            <RemoteSessionNode key={session.id} peerId={peerId} session={session} />
          ))}
        </div>
      )}
    </DropArea>
  )
}

function RemoteChatHistory({ peerId }: { peerId: string }) {
  const { t } = useTranslation()
  const { mode } = useWorkspace()
  const sessions = usePeersStore((s) => s.sessionsByPeer[peerId] ?? EMPTY_LIST) as SessionInfo[]
  const folders = usePeersStore((s) => s.foldersByPeer[peerId] ?? EMPTY_LIST) as FolderInfo[]
  const request = useRemoteRequest(peerId)
  const canAct = usePeersStore((s) => {
    const peer = s.snapshot?.peers.find((p) => p.peerId === peerId)
    return peer?.grants.control === true && !!peer.online
  })
  const [creatingFolder, setCreatingFolder] = useState(false)
  const { selectionMode, selectedIds, selectedFolderIds, exitSelectionMode } = useSelection()
  const totalSelected = selectedIds.size + selectedFolderIds.size
  // While a chat of THIS desktop is dragged, "Pinned" and "Archived" show up empty as destinations.
  const draggingSession = useDraggedMovableSession()?.peerId === peerId

  const handleBulkDelete = async () => {
    // One after the other: the other machine rewrites its chat index on each delete.
    for (const id of selectedIds) await request({ type: "sessions:delete", sessionId: remoteIdOf(id) }).catch(() => {})
    for (const id of selectedFolderIds) await request({ type: "folders:delete", folderId: id }).catch(() => {})
    exitSelectionMode()
  }

  // Same ordering and filtering as the local list: a block's position follows the most
  // recent activity of the chat or of its sub-chats; routine runs and a fragment's own
  // chat never take a row.
  const activity = useMemo(() => sessionActivityMap(sessions), [sessions])
  const activityOf = (session: SessionInfo) => activity.get(session.id) ?? session.updatedAt
  const modeSessions = useMemo(
    () =>
      sessions
        .filter((s) => s.mode === mode && !s.routineId && !s.overlay && !isEmbeddedArtifactChat(s))
        .sort((a, b) => (activity.get(b.id) ?? b.updatedAt) - (activity.get(a.id) ?? a.updatedAt)),
    [sessions, mode, activity],
  )
  const childrenByParent = useMemo(() => {
    const map: Record<string, SessionInfo[]> = {}
    for (const s of sessions) {
      if (s.parentId && !s.archived) (map[s.parentId] ??= []).push(s)
    }
    for (const children of Object.values(map)) children.sort((a, b) => b.updatedAt - a.updatedAt)
    return map
  }, [sessions])

  const active = modeSessions.filter((s) => !s.archived && !s.parentId)
  const archivedSessions = modeSessions.filter((s) => s.archived && !s.parentId)
  const modeFolders = folders.filter((f) => f.mode === mode)
  const activeFolders = modeFolders.filter((f) => !f.archived)
  const archivedFolders = modeFolders.filter((f) => f.archived)
  const archivedFolderIds = new Set(archivedFolders.map((f) => f.id))
  const folderActivity = (folderId: string) =>
    active.filter((s) => s.folderId === folderId).reduce((latest, s) => Math.max(latest, activityOf(s)), 0)
  const sortedFolders = [...activeFolders].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return folderActivity(b.id) - folderActivity(a.id)
  })
  const sortedArchivedFolders = [...archivedFolders].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return b.createdAt - a.createdAt
  })
  const rootSessions = active
    .filter((s) => !s.folderId || !activeFolders.some((f) => f.id === s.folderId))
    .sort((a, b) => activityOf(b) - activityOf(a))
  const archivedInActiveFolders = archivedSessions.filter((s) => s.folderId != null && !archivedFolderIds.has(s.folderId))
  const activeFoldersWithArchived = activeFolders
    .filter((f) => archivedInActiveFolders.some((s) => s.folderId === f.id))
    .sort((a, b) => a.name.localeCompare(b.name))
  const archived = archivedSessions.filter((s) => !s.folderId)
  const pinned = rootSessions.filter((s) => s.pinned)
  const recent = rootSessions.filter((s) => !s.pinned)

  return (
    <>
      {selectionMode && totalSelected > 0 && (
        <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={exitSelectionMode}
              className="flex size-4 items-center justify-center rounded transition-colors hover:bg-sidebar-foreground/10"
              aria-label={t("sidebar.selection.exit")}
            >
              <X className="size-3" />
            </button>
            <span className="text-xs font-medium text-sidebar-foreground">
              {t("sidebar.selection.selectedCount", { count: totalSelected })}
            </span>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={() => void handleBulkDelete()} className="text-red-500 hover:bg-red-500/10 hover:text-red-400" aria-label={t("sidebar.selection.deleteSelected")}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      )}

      <AccordionGroup
        label={t("sidebar.groups.folders")}
        action={
          canAct &&
          !selectionMode && (
            <TooltipProvider delay={300}>
              <div className="flex items-center gap-1">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={t("sidebar.folder.organize")}
                        onClick={(e) => {
                          e.stopPropagation()
                          // It runs on that machine: the map of automatic folders lives there.
                          void request({ type: "sidebar:organize" }).catch(() => {})
                        }}
                        className={GROUP_ACTION_CLASS}
                      />
                    }
                  >
                    <Wand2 className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="top">{t("sidebar.folder.organize")}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={t("sidebar.folder.newFolderTitle")}
                        onClick={(e) => {
                          e.stopPropagation()
                          setCreatingFolder(true)
                        }}
                        className={GROUP_ACTION_CLASS}
                      />
                    }
                  >
                    <FolderPlus className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent side="top">{t("sidebar.folder.newFolderTitle")}</TooltipContent>
                </Tooltip>
              </div>
            </TooltipProvider>
          )
        }
      >
        <SidebarMenu>
          {sortedFolders.map((folder) => (
            <RemoteFolderItem
              key={folder.id}
              peerId={peerId}
              folder={folder}
              sessions={active.filter((s) => s.folderId === folder.id)}
              childrenByParent={childrenByParent}
            />
          ))}
          {sortedFolders.length === 0 && (
            <div className="px-3 py-1 text-xs text-sidebar-foreground/50">{t("sidebar.folder.none")}</div>
          )}
        </SidebarMenu>
      </AccordionGroup>

      {(pinned.length > 0 || draggingSession) && (
        <AccordionGroup label={t("sidebar.groups.pinned")} dropTarget={{ type: "pinned" }}>
          <SidebarMenu>
            {pinned.map((session) => (
              <RemoteSessionNode key={session.id} peerId={peerId} session={session} childSessions={childrenByParent[session.id]} />
            ))}
            {pinned.length === 0 && (
              <div className="mx-2 rounded-md border border-dashed border-sidebar-border px-2 py-1.5 text-xs text-sidebar-foreground/50">
                {t("sidebar.groups.dropToPin")}
              </div>
            )}
          </SidebarMenu>
        </AccordionGroup>
      )}

      <AccordionGroup label={t("sidebar.groups.chats")} dropTarget={{ type: "chats" }}>
        <SidebarMenu>
          <RunningElsewhere skipPeerId={peerId} />
          {recent.map((session) => (
            <RemoteSessionNode key={session.id} peerId={peerId} session={session} childSessions={childrenByParent[session.id]} />
          ))}
          {recent.length === 0 && (
            <div className="px-3 py-1 text-xs text-sidebar-foreground/50">{t("sidebar.groups.noChats")}</div>
          )}
        </SidebarMenu>
      </AccordionGroup>

      {(archived.length > 0 || sortedArchivedFolders.length > 0 || activeFoldersWithArchived.length > 0 || draggingSession) && (
        <AccordionGroup label={t("sidebar.groups.archived")} defaultExpanded={false} dropTarget={{ type: "archived" }}>
          <SidebarMenu>
            {sortedArchivedFolders.map((folder) => (
              <RemoteFolderItem
                key={folder.id}
                peerId={peerId}
                folder={folder}
                sessions={archivedSessions.filter((s) => s.folderId === folder.id)}
                childrenByParent={childrenByParent}
              />
            ))}
            {activeFoldersWithArchived.map((folder) => (
              <RemoteArchivedFolderGroup
                key={`arch:${folder.id}`}
                peerId={peerId}
                folder={folder}
                sessions={archivedInActiveFolders.filter((s) => s.folderId === folder.id)}
              />
            ))}
            {archived.map((session) => (
              <RemoteSessionNode key={session.id} peerId={peerId} session={session} />
            ))}
          </SidebarMenu>
        </AccordionGroup>
      )}

      <PromptDialog
        open={creatingFolder}
        onOpenChange={setCreatingFolder}
        title={t("sidebar.folder.newFolderTitle")}
        placeholder={t("sidebar.folder.newFolderPlaceholder")}
        onSubmit={(name) => void request({ type: "folders:create", mode, name })}
      />
    </>
  )
}

/** The whole sidebar body while another desktop is the environment: same blocks as at home. */
function RemoteSidebarContent({ peerId }: { peerId: string }) {
  const { t } = useTranslation()
  const peer = usePeersStore((s) => s.snapshot?.peers.find((p) => p.peerId === peerId))
  const { mode } = useWorkspace()
  const online = !!peer?.online
  const control = peer?.grants.control === true
  const name = peer?.name ?? ""
  return (
    <SidebarPeerContext.Provider value={peerId}>
    <div className="flex min-w-0 flex-col overflow-x-hidden select-none">
      {!online && (
        <div className="mx-2 mt-2 flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-1.5 text-[11px] leading-snug text-muted-foreground">
          <WifiOff className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {t("peers.env.offline", { name })}
            {peer?.error ? ` ${t(`peers.error_${peer.error}`)}` : null}
          </span>
        </div>
      )}
      {control && online ? (
        <div className="flex flex-col gap-1 px-2 py-2">
          <RemoteNewChatButton peerId={peerId} />
        </div>
      ) : online ? (
        <p className="px-4 py-2 text-[11px] text-muted-foreground">{t("peers.remote.readOnly", { name })}</p>
      ) : null}
      {control && online && (
        <div className="space-y-1 px-2 pb-2">
          <RoutinesButton />
          {mode === "code" && <PipelineButton />}
          <MemoriesButton />
          <McpSkillsButton />
          <UsageButton />
        </div>
      )}
      <SidebarSeparator className="mx-3" />
      <RemoteChatHistory peerId={peerId} />
    </div>
    </SidebarPeerContext.Provider>
  )
}

export function AppSidebar() {
  const initialize = useSessionStore((s) => s.initialize)
  const initQueue = useMessageQueueStore((s) => s.initialize)
  const openSettings = useSettingsUi((s) => s.openSettings)
  // Another desktop picked in the environment selector: the list is that machine's.
  const env = usePeersStore((s) => s.env)

  useEffect(() => {
    void initialize()
    void initQueue()
    startMessageScheduler()
    startPeersMirror()
  }, [initialize, initQueue])

  return (
    <SelectionProvider>
      <Sidebar variant="floating" collapsible="offcanvas">
        <SidebarHeader>
          <ModeTabs />
        </SidebarHeader>
        <SidebarContent>
          {env !== "local" ? (
            <RemoteSidebarContent peerId={env} />
          ) : (
          <div className="flex min-w-0 flex-col overflow-x-hidden select-none">
            <div className="flex flex-col gap-1 px-2 py-2">
              <NewChatButton />
            </div>
            <div className="space-y-1 px-2 pb-2">
              <FragmentsButton />
              <LabButton />
              <RoutinesButton />
              <PipelineButton />
              <MemoriesButton />
              <McpSkillsButton />
              <UsageButton />
            </div>
            <SidebarSeparator className="mx-3" />
            <ChatHistory />
          </div>
          )}
        </SidebarContent>
        <SidebarFooter className="p-0">
          <AccountSection onOpenSettings={() => openSettings()} />
        </SidebarFooter>
      </Sidebar>
    </SelectionProvider>
  )
}

function AccountSection({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { t } = useTranslation()
  // In the peers store: the environment selector opens the same modal.
  const connectOpen = usePeersStore((s) => s.connectOpen)
  const setConnectOpen = usePeersStore((s) => s.setConnectOpen)
  const openConnect = usePeersStore((s) => s.openConnect)
  const peers = usePeersStore((s) => s.snapshot?.peers ?? EMPTY_LIST)

  return (
    <>
      <ConnectAppDialog open={connectOpen} onOpenChange={setConnectOpen} />
      <div className="flex flex-col gap-1 px-2 py-2">
        {peers.length > 0 ? (
          // With a desktop paired, the environment selector takes the place of
          // the full button and "connect an app" collapses into the phone icon:
          // one place to say WHERE you are, one to connect something else.
          <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1">
              <EnvironmentSelector />
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => openConnect("phone")}
              aria-label={t("sidebar.account.connectApp")}
              className="size-8 shrink-0 rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
            >
              <Smartphone className="size-4" />
            </Button>
          </div>
        ) : (
          <Button
            variant="ghost"
            onClick={() => setConnectOpen(true)}
            className="w-full justify-start gap-2 text-xs font-normal text-muted-foreground hover:text-foreground rounded-sm p-2"
          >
            <Smartphone className="size-4" />
            {t("sidebar.account.connectApp")}
          </Button>
        )}
        <SidebarSeparator className="my-1" />
        <AccountDropdown onOpenSettings={onOpenSettings} />
      </div>
    </>
  )
}
