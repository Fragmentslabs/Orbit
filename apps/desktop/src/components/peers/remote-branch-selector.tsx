import { useCallback, useEffect, useState } from "react"
import { Trans, useTranslation } from "react-i18next"
import { ArrowDown, ArrowUp, Check, GitBranch, Loader2Icon, PlusIcon } from "lucide-react"
import type { BranchesResponse, GitInfoResponse, GitSyncResponse } from "@shared/companion"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Hint } from "@/components/ui/hint"
import { cn } from "@/lib/utils"
import { peersApi } from "@/src/lib/ipc"
import { usedByWorktreeIn } from "@/src/components/branch-selector"

/**
 * The branch of a chat's folder ON the paired desktop: switch, create, commit-and-switch and
 * pull/push, through the same companion requests the phone uses. Git runs on that machine; this
 * one only asks. Without `canAct` (the `control` grant) it stays a label.
 */
export function RemoteBranchSelector({ peerId, directory, canAct }: { peerId: string; directory: string; canAct: boolean }) {
  const { t } = useTranslation()
  const [data, setData] = useState<BranchesResponse | null>(null)
  const [info, setInfo] = useState<GitInfoResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [conflict, setConflict] = useState<{ branch: string; error: string } | null>(null)
  const [usedBy, setUsedBy] = useState<{ branch: string; path: string } | null>(null)
  const [commitOpen, setCommitOpen] = useState(false)
  const [commitMessage, setCommitMessage] = useState("")
  const [createOpen, setCreateOpen] = useState(false)
  const [branchName, setBranchName] = useState("")
  const [createError, setCreateError] = useState<string | null>(null)
  const [syncError, setSyncError] = useState<string | null>(null)

  const ask = useCallback(
    <T,>(payload: { type: string; [key: string]: unknown }) => peersApi.request<T>(peerId, { ...payload, directory }),
    [peerId, directory],
  )

  const refresh = useCallback(async () => {
    try {
      const [branches, git] = await Promise.all([
        ask<BranchesResponse>({ type: "git:branches" }),
        ask<GitInfoResponse>({ type: "git:info" }).catch(() => null),
      ])
      setData(branches)
      setInfo(git)
    } catch {
      setData(null)
    }
  }, [ask])

  useEffect(() => {
    setData(null)
    setInfo(null)
    void refresh()
  }, [refresh])

  const checkout = useCallback(
    async (branch: string) => {
      setBusy(true)
      try {
        await ask({ type: "git:checkout", branch })
        await refresh()
        return true
      } catch (err) {
        const message = (err as Error).message
        const path = usedByWorktreeIn(message)
        if (path) setUsedBy({ branch, path })
        else setConflict({ branch, error: message })
        return false
      } finally {
        setBusy(false)
      }
    },
    [ask, refresh],
  )

  const commitAndSwitch = async () => {
    if (!conflict || !commitMessage.trim()) return
    setBusy(true)
    try {
      await ask({ type: "git:commit", message: commitMessage.trim() })
      setCommitOpen(false)
      setCommitMessage("")
      const branch = conflict.branch
      setConflict(null)
      await checkout(branch)
    } catch (err) {
      setCommitOpen(false)
      setConflict({ branch: conflict.branch, error: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const create = async () => {
    const name = branchName.trim()
    if (!name || busy) return
    setBusy(true)
    setCreateError(null)
    try {
      await ask({ type: "git:create-branch", branch: name })
      setCreateOpen(false)
      setBranchName("")
      await refresh()
    } catch (err) {
      setCreateError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const sync = async (kind: "pull" | "push") => {
    setOpen(false)
    setBusy(true)
    try {
      const res = await ask<GitSyncResponse>({ type: kind === "pull" ? "git:pull" : "git:push" })
      if (res && !res.ok) setSyncError(res.message || t("branch.unknownError"))
      await refresh()
    } catch (err) {
      setSyncError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!data || data.branches.length === 0) return null
  const label = data.current || t("branch.detached")

  if (!canAct) {
    return (
      <span className="flex min-w-0 max-w-32 items-center gap-1 rounded-md bg-muted/60 px-1.5 py-0.5 text-[11px] text-muted-foreground">
        <GitBranch className="size-3" />
        <span className="truncate">{label}</span>
      </span>
    )
  }

  const ahead = info?.ahead ?? 0
  const behind = info?.behind ?? 0

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <Hint label={label}>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                disabled={busy}
                className="flex h-6 min-w-0 max-w-40 items-center gap-1 rounded-md border border-border px-1.5 text-[11px] transition-colors hover:bg-accent hover:text-accent-foreground"
              />
            }
          >
            {busy ? <Loader2Icon className="size-3 animate-spin" /> : <GitBranch className="size-3 text-muted-foreground" />}
            <span className="truncate">{label}</span>
            {info?.dirty ? <span className="size-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden /> : null}
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent align="start" className="w-52 p-1">
          <div className="max-h-64 overflow-y-auto">
            {data.branches.map((branch) => {
              const active = branch === data.current
              return (
                <button
                  key={branch}
                  type="button"
                  title={branch}
                  onClick={() => {
                    setOpen(false)
                    if (!active) void checkout(branch)
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                    active ? "bg-primary/10 text-primary" : "hover:bg-foreground/10",
                  )}
                >
                  <GitBranch className="size-3 shrink-0" />
                  <span className="flex-1 truncate">{branch}</span>
                  {active && <Check className="size-3 shrink-0" />}
                </button>
              )
            })}
          </div>
          <div className="mt-1 flex flex-col border-t border-foreground/10 pt-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                setBranchName("")
                setCreateError(null)
                setCreateOpen(true)
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
            >
              <PlusIcon className="size-3.5 shrink-0" />
              {t("branch.newBranch")}
            </button>
            {info?.hasRemote ? (
              <>
                <button
                  type="button"
                  onClick={() => void sync("pull")}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                >
                  <ArrowDown className="size-3.5 shrink-0" />
                  <span className="flex-1 text-left">{t("branch.pull")}</span>
                  {behind > 0 ? <span className="tabular-nums">{behind}</span> : null}
                </button>
                <button
                  type="button"
                  onClick={() => void sync("push")}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                >
                  <ArrowUp className="size-3.5 shrink-0" />
                  <span className="flex-1 text-left">{t("branch.push")}</span>
                  {ahead > 0 ? <span className="tabular-nums">{ahead}</span> : null}
                </button>
              </>
            ) : null}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={conflict !== null && !commitOpen} onOpenChange={(v) => !v && setConflict(null)}>
        <DialogContent className="sm:max-w-md" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t("branch.uncommittedTitle")}</DialogTitle>
            <DialogDescription>
              <Trans i18nKey="branch.uncommittedDesc" values={{ branch: conflict?.branch }} components={{ strong: <strong /> }} />
              <pre className="mt-2 max-h-24 overflow-auto rounded bg-muted p-2 text-xs text-muted-foreground">{conflict?.error}</pre>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col gap-2 sm:flex-col">
            <Button
              className="w-full"
              onClick={() => {
                setCommitMessage(t("branch.wipDefault", { branch: conflict?.branch }))
                setCommitOpen(true)
              }}
            >
              {t("branch.commitChanges")}
            </Button>
            <Button variant="outline" className="w-full" onClick={() => setConflict(null)}>
              {t("common.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={commitOpen} onOpenChange={setCommitOpen}>
        <DialogContent className="sm:max-w-sm" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t("branch.commitTitle")}</DialogTitle>
            <DialogDescription>{t("branch.commitDesc")}</DialogDescription>
          </DialogHeader>
          <Input value={commitMessage} onChange={(e) => setCommitMessage(e.target.value)} placeholder={t("branch.wipPlaceholder")} autoFocus />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCommitOpen(false)} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void commitAndSwitch()} disabled={!commitMessage.trim() || busy}>
              {busy ? t("branch.committing") : t("branch.commitAndSwitch")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={usedBy !== null} onOpenChange={(v) => !v && setUsedBy(null)}>
        <DialogContent className="sm:max-w-md" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t("branch.inUseTitle", { branch: usedBy?.branch })}</DialogTitle>
            <DialogDescription>
              {t("branch.inUseDescription")}
              <span className="mt-2 block break-all rounded bg-muted p-2 font-mono text-xs text-muted-foreground">{usedBy?.path}</span>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setUsedBy(null)}>{t("common.close")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-sm" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t("branch.createTitle")}</DialogTitle>
            <DialogDescription>{t("branch.createDesc")}</DialogDescription>
          </DialogHeader>
          <Input
            value={branchName}
            onChange={(e) => {
              setBranchName(e.target.value)
              setCreateError(null)
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void create()
            }}
            placeholder={t("branch.createPlaceholder")}
            autoFocus
          />
          {createError && <p className="mt-1 break-words font-mono text-xs text-destructive">{createError}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void create()} disabled={!branchName.trim() || busy}>
              {busy ? t("branch.creating") : t("branch.createAndSwitch")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={syncError !== null} onOpenChange={(v) => !v && setSyncError(null)}>
        <DialogContent className="sm:max-w-md" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t("branch.syncFailed")}</DialogTitle>
            <DialogDescription>
              <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs text-muted-foreground">{syncError}</pre>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setSyncError(null)}>{t("common.close")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
