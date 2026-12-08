import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { FolderGit2, Loader2Icon, PlusIcon } from "lucide-react"
import type { BranchesResponse } from "@shared/companion"
import { BASE_REMOTE, type CreateWorktreeResult, type WorktreeInfo, type WorktreeList } from "@shared/worktrees"
import type { SessionInfo } from "@shared/chat"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Hint } from "@/components/ui/hint"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { peersApi } from "@/src/lib/ipc"
import { WorktreeRow } from "@/src/components/worktree-selector"
import { remoteIdOf } from "@/src/hooks/use-remote-session-actions"

/**
 * Worktrees of a chat's folder ON the paired desktop: list, switch the chat to one, create and
 * remove. Git and the folders live there; this side asks with the `control` grant (the same
 * requests the phone uses) and the chat's folder is changed by that machine (`sessions:set-directory`).
 */
export function RemoteWorktreeSelector({ peerId, session }: { peerId: string; session: SessionInfo }) {
  const { t } = useTranslation()
  const folder = session.directory
  const [list, setList] = useState<WorktreeList | null>(null)
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [removing, setRemoving] = useState<WorktreeInfo | null>(null)
  const [error, setError] = useState<string | null>(null)

  const ask = useCallback(
    <T,>(payload: { type: string; [key: string]: unknown }) => peersApi.request<T>(peerId, payload),
    [peerId],
  )
  const load = useCallback(async () => {
    if (!folder) return
    try {
      setList(await ask<WorktreeList | null>({ type: "worktree:list", folder }))
    } catch {
      setList(null)
    }
  }, [ask, folder])

  useEffect(() => {
    setList(null)
    void load()
  }, [load])
  useEffect(() => {
    if (open) void load()
  }, [open, load])

  const switchTo = useCallback(
    async (directory: string) => {
      try {
        await ask({ type: "sessions:set-directory", sessionId: remoteIdOf(session.id), directory })
      } catch (err) {
        setError((err as Error).message)
      }
    },
    [ask, session.id],
  )

  if (!folder || !list) return null
  const current = list.worktrees.find((w) => w.path === list.current)
  const label = !current || current.primary ? t("worktree.main") : current.name

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <Hint label={t("worktree.currentTitle", { name: label })}>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className={cn(
                  "flex h-6 min-w-0 max-w-32 items-center gap-1 rounded-md border px-1.5 text-[11px] transition-colors hover:bg-accent hover:text-accent-foreground",
                  current && !current.primary ? "border-primary/40 bg-primary/5" : "border-border",
                )}
              />
            }
          >
            <FolderGit2 className={cn("size-3", current && !current.primary ? "text-primary" : "text-muted-foreground")} />
            <span className="truncate">{label}</span>
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent align="start" className="w-72 p-1">
          <p className="px-2 pb-1 pt-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{t("worktree.title")}</p>
          {list.worktrees.map((w) => (
            <WorktreeRow
              key={w.path}
              worktree={w}
              current={w.path === list.current}
              onChoose={() => {
                setOpen(false)
                if (w.path !== list.current) void switchTo(w.folder)
              }}
              onRemove={() => {
                setOpen(false)
                setRemoving(w)
              }}
            />
          ))}
          <div className="mt-1 border-t border-foreground/10 pt-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                setCreating(true)
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
            >
              <PlusIcon className="size-3.5 shrink-0" />
              {t("worktree.new")}
            </button>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>

      <CreateDialog
        open={creating}
        onOpenChange={setCreating}
        folder={folder}
        repo={list.repo}
        defaultRemote={list.defaultRemote}
        suggestedName={session.title}
        ask={ask}
        onCreated={async (created, switchChat) => {
          await load()
          if (switchChat) await switchTo(created.folder)
        }}
      />
      <RemoveDialog worktree={removing} folder={folder} ask={ask} onOpenChange={(v) => !v && setRemoving(null)} onRemoved={load} />

      <Dialog open={error !== null} onOpenChange={(v) => !v && setError(null)}>
        <DialogContent className="sm:max-w-md" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t("worktree.switchFailed")}</DialogTitle>
            <DialogDescription>
              <span className="mt-2 block break-words rounded bg-muted p-2 font-mono text-xs text-muted-foreground">{error}</span>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setError(null)}>{t("common.close")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

type Ask = <T>(payload: { type: string; [key: string]: unknown }) => Promise<T>

function CreateDialog({ open, onOpenChange, folder, repo, defaultRemote, suggestedName, ask, onCreated }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  folder: string
  repo: string
  defaultRemote?: string
  suggestedName?: string
  ask: Ask
  onCreated: (created: CreateWorktreeResult, switchChat: boolean) => Promise<void>
}) {
  const { t } = useTranslation()
  const [name, setName] = useState("")
  const [base, setBase] = useState("")
  const [switchChat, setSwitchChat] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [branches, setBranches] = useState<BranchesResponse | null>(null)

  useEffect(() => {
    if (!open) return
    setName(suggestedName && !/^nova sess/i.test(suggestedName) ? suggestedName : "")
    setBase("")
    setSwitchChat(true)
    setError(null)
    ask<BranchesResponse>({ type: "git:branches", directory: repo }).then(setBranches).catch(() => setBranches(null))
  }, [open, suggestedName, repo, ask])

  const confirm = async () => {
    if (!name.trim() || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const created = await ask<CreateWorktreeResult>({ type: "worktree:create", folder, name: name.trim(), ...(base ? { base } : {}) })
      onOpenChange(false)
      await onCreated(created, switchChat)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !submitting && onOpenChange(v)}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("worktree.createTitle")}</DialogTitle>
          <DialogDescription>{t("worktree.createDescription")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <p className="text-xs font-medium">{t("worktree.name")}</p>
            <Input
              value={name}
              autoFocus
              onChange={(e) => {
                setName(e.target.value)
                setError(null)
              }}
              onKeyDown={(e) => e.key === "Enter" && void confirm()}
              placeholder={t("worktree.namePlaceholder")}
            />
            <p className="text-[11px] text-muted-foreground">{t("worktree.nameHint")}</p>
          </div>
          <div className="space-y-1">
            <p className="text-xs font-medium">{t("worktree.base")}</p>
            <select value={base} onChange={(e) => setBase(e.target.value)} className="h-8 w-full rounded-md border bg-transparent px-2 text-sm outline-none focus-visible:border-ring">
              <option value="" className="bg-popover text-popover-foreground">{t("worktree.currentBase", { branch: branches?.current ?? "HEAD" })}</option>
              {defaultRemote && <option value={BASE_REMOTE} className="bg-popover text-popover-foreground">{t("worktree.remoteBase", { remote: defaultRemote })}</option>}
              {(branches?.branches ?? []).filter((b) => b !== branches?.current).map((b) => (
                <option key={b} value={b} className="bg-popover text-popover-foreground">{b}</option>
              ))}
            </select>
          </div>
          <label className="flex cursor-pointer items-center gap-2">
            <Switch checked={switchChat} onCheckedChange={setSwitchChat} />
            <span className="text-xs">{t("worktree.switchToIt")}</span>
          </label>
          {submitting && (
            <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Loader2Icon className="size-3 animate-spin" />
              {t("worktree.preparing")}
            </p>
          )}
          {error && <p className="break-words font-mono text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>{t("common.cancel")}</Button>
          <Button onClick={() => void confirm()} disabled={!name.trim() || submitting}>{t("worktree.create")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RemoveDialog({ worktree, folder, ask, onOpenChange, onRemoved }: {
  worktree: WorktreeInfo | null
  folder: string
  ask: Ask
  onOpenChange: (open: boolean) => void
  onRemoved: () => Promise<void>
}) {
  const { t } = useTranslation()
  const [deleteBranch, setDeleteBranch] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setDeleteBranch(false)
    setError(null)
  }, [worktree?.path])
  if (!worktree) return null

  const confirm = async () => {
    setSubmitting(true)
    setError(null)
    try {
      await ask({ type: "worktree:remove", folder, path: worktree.path, ...(deleteBranch ? { deleteBranch: true } : {}) })
      onOpenChange(false)
      await onRemoved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !submitting && onOpenChange(v)}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("worktree.removeTitle", { name: worktree.name })}</DialogTitle>
          <DialogDescription>{t("worktree.removeDescription")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-xs">
          {worktree.changes > 0 && <p className="rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-destructive">{t("worktree.removeChanges", { count: worktree.changes })}</p>}
          {worktree.origin === "external" && <p className="rounded-md border border-yellow-500/30 bg-yellow-500/10 px-2.5 py-2 text-yellow-700 dark:text-yellow-300">{t("worktree.removeExternal", { path: worktree.path })}</p>}
          {worktree.branch && (
            <label className="flex cursor-pointer items-center gap-2">
              <Switch checked={deleteBranch} onCheckedChange={setDeleteBranch} />
              <span>
                {t("worktree.deleteBranch", { branch: worktree.branch })}
                {worktree.ahead > 0 && deleteBranch && <span className="block text-[11px] text-destructive">{t("worktree.deleteBranchWarning", { count: worktree.ahead })}</span>}
              </span>
            </label>
          )}
          {error && <p className="break-words font-mono text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>{t("common.cancel")}</Button>
          <Button variant="destructive" onClick={() => void confirm()} disabled={submitting}>
            {submitting ? <Loader2Icon className="size-3.5 animate-spin" /> : null}
            {t("worktree.remove")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
