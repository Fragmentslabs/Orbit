import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { FileIcon, Layers, Sparkles } from "lucide-react"
import { cn } from "@/lib/utils"
import { normalizeText } from "@shared/memory"
import { usePromptInputController, usePromptInputAttachments } from "@/src/components/ai/prompt-input"
import { useReferenceCommands, commandMatches, type SlashCommand } from "@/src/lib/slash-commands"
import type { WorkspaceInvoke } from "@/src/lib/workspace-invoker"
import { Truncate } from "@/components/ui/truncated-text"

/**
 * The "@" palette — REFERENCES: everything that enters the context of the request.
 *
 * The "/" is for commands and modes (what is executed); the "@" is for references (what
 * is attached): skills, MCP servers and files of the project folder. Before,
 * skills and MCP appeared in the "/" with "@" in front and the "@" opened only the
 * files — the same prefix pointing to different lists.
 *
 * The palette closes as soon as there is a space after the "@": the text already is a
 * complete reference ("@web_recon ").
 */

const MAX_FILES = 2000

type Item =
  | { kind: "command"; command: SlashCommand }
  | { kind: "file"; path: string; name: string }

function fileMatches(filePath: string, query: string): boolean {
  if (!query) return true
  const haystack = normalizeText(filePath.replace(/[/\\]/g, "/"))
  return query.split(" ").every((token) => haystack.includes(token))
}

const NO_COMMANDS: SlashCommand[] = []

export function ReferencePalette({ directory, servers, children, className, invoke, fileReferences = true }: {
  directory?: string
  /** Where the files are read from (another desktop's, over the peers connection); default: this computer. */
  invoke?: WorkspaceInvoke
  /** Off for a chat whose skills and servers are not the ones on screen. */
  fileReferences?: boolean
  /** Narrowing of MCP servers of this conversation (`undefined` = all). */
  servers?: string[] | null
  children: ReactNode
  className?: string
}) {
  const { t } = useTranslation()
  const controller = usePromptInputController()
  const attachments = usePromptInputAttachments()
  const value = controller.textInput.value
  const local = useReferenceCommands(undefined, { servers })
  const commands = fileReferences ? local : NO_COMMANDS
  const call: WorkspaceInvoke = invoke ?? ((channel, ...args) => window.ipcRenderer.invoke(channel, ...args))

  const open = value.startsWith("@") && !value.slice(1).includes(" ")
  const query = open ? normalizeText(value.slice(1)) : ""

  const [files, setFiles] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const loadedDir = useRef<string | undefined>()
  const baseDir = useMemo(() => directory?.replace(/\\/g, "/") ?? "", [directory])

  useEffect(() => {
    if (!open || !directory) return
    if (loadedDir.current === directory) return
    loadedDir.current = directory
    setLoading(true)
    call("fs:listFilesRecursive", directory)
      .then((result: unknown) => {
        const r = result as { ok: true; files: string[] } | { ok: false; error: string }
        if (r.ok) {
          setFiles(r.files.slice(0, MAX_FILES))
        }
      })
      .finally(() => setLoading(false))
  }, [open, directory]) // eslint-disable-line react-hooks/exhaustive-deps -- `call` is rebuilt every render; the folder is what decides

  const items = useMemo<Item[]>(() => {
    const list: Item[] = []
    for (const command of commands) {
      if (!commandMatches(command, query)) continue
      list.push({ kind: "command", command })
    }
    for (const path of files) {
      if (!fileMatches(path, query)) continue
      list.push({ kind: "file", path, name: path.split("/").pop() ?? path })
    }
    return list
  }, [commands, files, query])

  // Sections: skills, MCP and files — the order of the references is the same in
  // which they appear in the text (@skill, @mcp:name, attached file).
  const sections = useMemo(() => {
    const skills = items.filter((i) => i.kind === "command" && i.command.group === "Skills")
    const mcp = items.filter((i) => i.kind === "command" && i.command.group === "MCP")
    const docs = items.filter((i) => i.kind === "file")
    return [
      { id: "skills", label: t("referencePalette.skills"), icon: Sparkles, items: skills },
      { id: "mcp", label: t("referencePalette.mcp"), icon: Layers, items: mcp },
      { id: "files", label: t("referencePalette.files"), icon: FileIcon, items: docs },
    ].filter((s) => s.items.length > 0)
  }, [items, t])

  const [highlight, setHighlight] = useState(0)

  useEffect(() => {
    setHighlight(0)
  }, [query, open])

  const select = async (item: Item) => {
    if (item.kind === "command") {
      item.command.run({ setText: controller.textInput.setInput })
      return
    }
    if (!directory) return
    const fullPath = `${baseDir}/${item.path}`
    const result = await call("fs:readFileAsDataUrl", fullPath)
      .then((r: unknown) => r as { dataUrl: string } | { error: string })
    if ("error" in result) return
    const response = await fetch(result.dataUrl)
    const blob = await response.blob()
    const filename = item.path.split("/").pop() ?? item.path
    const file = new File([blob], filename, { type: blob.type })
    attachments.add([file])
    controller.textInput.clear()
  }

  const handleKeyDownCapture = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!open || items.length === 0) return
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      e.stopPropagation()
      setHighlight((h) => {
        const delta = e.key === "ArrowDown" ? 1 : -1
        return (h + delta + items.length) % items.length
      })
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault()
      e.stopPropagation()
      void select(items[Math.min(highlight, items.length - 1)])
    } else if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      controller.textInput.clear()
    }
  }

  return (
    <div className={cn("relative", className)} onKeyDownCapture={handleKeyDownCapture}>
      {open && (items.length > 0 || loading) && (
        <div className="absolute bottom-full left-0 right-0 z-50 mb-2 max-h-80 overflow-y-auto rounded-xl border-2 border-sidebar-border bg-popover p-1.5 text-popover-foreground shadow-lg">
          {loading && (
            <p className="px-2 py-2 text-xs text-muted-foreground">{t("referencePalette.loading")}</p>
          )}
          {sections.map((section) => {
            const Icon = section.icon
            return (
              <div key={section.id}>
                <p className="flex items-center gap-1 px-2 pb-0.5 pt-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                  <Icon className="size-3" /> {section.label}
                </p>
                {section.items.map((item) => {
                  const index = items.indexOf(item)
                  const label = item.kind === "command" ? item.command.label : item.name
                  const description =
                    item.kind === "command" ? item.command.description : item.kind === "file" ? item.path : undefined
                  return (
                    <button
                      key={item.kind === "command" ? item.command.id : `file:${item.path}`}
                      type="button"
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
                        index === highlight && "bg-accent text-accent-foreground",
                      )}
                      onMouseEnter={() => setHighlight(index)}
                      onMouseDown={(e) => {
                        // mousedown so as not to steal the focus from the textarea
                        e.preventDefault()
                        void select(item)
                      }}
                    >
                      {item.kind === "file" ? (
                        <FileIcon className="size-4 shrink-0 text-muted-foreground" />
                      ) : null}
                      <span className="shrink-0 font-medium">{label}</span>
                      {description && (
                        
                          <Truncate>
                              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                              {description}
                            </span>
                          </Truncate>
                      )}
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
      )}
      {children}
    </div>
  )
}
