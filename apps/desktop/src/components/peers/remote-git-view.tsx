import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { ChevronDownIcon, GitCommitHorizontal, Loader2, RefreshCw } from "lucide-react"
import type { GitChangedFile, GitCommit, GitDiffResponse, GitLogResponse, GitStatusResponse } from "@shared/companion"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { parsePatch } from "@/lib/unified-diff"
import { HighlightedDiffFile } from "@/src/components/diff-lines"
import { isNotRepoError } from "@/src/lib/git-errors"
import { peersApi } from "@/src/lib/ipc"

type Ask = <T>(payload: { type: string; [key: string]: unknown }) => Promise<T>

const STATUS_COLOR: Record<string, string> = {
  added: "text-emerald-500",
  untracked: "text-emerald-500",
  modified: "text-amber-500",
  renamed: "text-sky-500",
  deleted: "text-red-500",
}

/** A patch of the other machine, drawn with the same diff view the Changes tab uses here. */
function PatchView({ patch, path }: { patch: string; path: string }) {
  const { t } = useTranslation()
  const files = useMemo(() => parsePatch(patch), [patch])
  if (!patch.trim()) return <p className="px-3 py-2 text-xs text-muted-foreground">{t("peers.git.noPatch")}</p>
  return (
    <div className="min-w-0 border-t border-border/50 font-mono text-xs">
      {files.map((file, i) => (
        <HighlightedDiffFile key={i} file={file} filePath={path} wrap stickyHeader={false} />
      ))}
    </div>
  )
}

function ChangedFile({ file, directory, ask }: { file: GitChangedFile; directory: string; ask: Ask }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [patch, setPatch] = useState<GitDiffResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const toggle = () => {
    const next = !open
    setOpen(next)
    if (next && !patch) {
      ask<GitDiffResponse>({ type: "git:diff", directory, path: file.path })
        .then(setPatch)
        .catch((err: Error) => setError(err.message))
    }
  }
  return (
    <div className="overflow-hidden rounded-md border border-border/50">
      <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-2 bg-muted/50 px-3 py-1.5 text-left font-mono text-xs transition-colors hover:bg-accent/50">
        <ChevronDownIcon className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
        <span className={cn("shrink-0 text-[10px] uppercase", STATUS_COLOR[file.status])}>{t(`peers.git.status_${file.status}`)}</span>
        <span className="min-w-0 flex-1 truncate" title={file.path}>{file.path}</span>
        <span className="flex shrink-0 gap-2 text-[11px]">
          {file.added ? <span className="text-emerald-500">+{file.added}</span> : null}
          {file.deleted ? <span className="text-red-500">-{file.deleted}</span> : null}
        </span>
      </button>
      {open ? (
        error ? <p className="px-3 py-2 text-xs text-destructive">{error}</p>
        : !patch ? <div className="flex justify-center py-3"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>
        : <>
            <PatchView patch={patch.patch} path={file.path} />
            {patch.truncated ? <p className="px-3 py-1 text-[11px] text-muted-foreground">{t("peers.git.truncated")}</p> : null}
          </>
      ) : null}
    </div>
  )
}

function Changes({ directory, ask, canCommit }: { directory: string; ask: Ask; canCommit: boolean }) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<GitStatusResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    setError(null)
    ask<GitStatusResponse>({ type: "git:status", directory }).then(setStatus).catch((err: Error) => setError(err.message))
  }, [ask, directory])
  useEffect(() => {
    setStatus(null)
    load()
  }, [load])

  const commit = async () => {
    if (!message.trim()) return
    setBusy(true)
    try {
      await ask({ type: "git:commit", directory, message: message.trim() })
      setMessage("")
      load()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (error) return <p className="p-3 text-xs text-destructive">{isNotRepoError(error) ? t("peers.git.notRepo") : error}</p>
  if (!status) return <div className="flex flex-1 items-center justify-center"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
        {status.files.length === 0 ? <p className="p-3 text-center text-xs text-muted-foreground">{t("peers.git.clean")}</p> : null}
        {status.files.map((file) => <ChangedFile key={file.path} file={file} directory={directory} ask={ask} />)}
      </div>
      {canCommit && status.files.length > 0 ? (
        <div className="flex gap-2">
          <Input value={message} onChange={(e) => setMessage(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void commit()} placeholder={t("peers.git.commitPlaceholder")} className="h-8 text-xs" />
          <Button size="sm" disabled={!message.trim() || busy} onClick={() => void commit()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <GitCommitHorizontal className="size-3.5" />}
            {t("peers.git.commit")}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function CommitRow({ commit, directory, ask }: { commit: GitCommit; directory: string; ask: Ask }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [file, setFile] = useState<{ path: string; patch: string } | null>(null)
  const show = (path: string) => {
    ask<GitDiffResponse>({ type: "git:commit-diff", directory, hash: commit.hash, path })
      .then((res) => setFile({ path, patch: res.patch }))
      .catch(() => setFile({ path, patch: "" }))
  }
  return (
    <div className="overflow-hidden rounded-md border border-border/50">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-start gap-2 bg-muted/50 px-3 py-1.5 text-left text-xs transition-colors hover:bg-accent/50">
        <ChevronDownIcon className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{commit.message}</span>
          <span className="block truncate text-[11px] text-muted-foreground">
            {commit.hash.slice(0, 7)} · {commit.author} · {new Date(commit.date).toLocaleString()}
            {commit.refs.length ? ` · ${commit.refs.join(", ")}` : ""}
          </span>
        </span>
        <span className={cn("shrink-0 text-[10px]", commit.pushed ? "text-muted-foreground" : "text-amber-500")}>{commit.pushed ? t("peers.git.pushed") : t("peers.git.local")}</span>
      </button>
      {open ? (
        <div className="flex flex-col border-t border-border/50">
          {commit.body ? <p className="whitespace-pre-wrap px-3 py-2 text-xs text-muted-foreground">{commit.body}</p> : null}
          {commit.files.map((f) => (
            <button key={f.path} type="button" onClick={() => show(f.path)} className={cn("flex items-center gap-2 px-3 py-1 text-left font-mono text-[11px] hover:bg-accent/50", file?.path === f.path && "bg-accent/50")}>
              <span className={cn("shrink-0 text-[10px] uppercase", STATUS_COLOR[f.status])}>{t(`peers.git.status_${f.status}`)}</span>
              <span className="min-w-0 truncate">{f.path}</span>
            </button>
          ))}
          {file ? <PatchView patch={file.patch} path={file.path} /> : null}
        </div>
      ) : null}
    </div>
  )
}

function History({ directory, ask }: { directory: string; ask: Ask }) {
  const { t } = useTranslation()
  const [commits, setCommits] = useState<GitCommit[] | null>(null)
  const [more, setMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const page = useCallback(
    async (skip: number) => {
      setLoading(true)
      try {
        const res = await ask<GitLogResponse>({ type: "git:log", directory, skip })
        setCommits((prev) => (skip === 0 ? res.commits : [...(prev ?? []), ...res.commits]))
        setMore(res.hasMore)
      } catch (err) {
        setError((err as Error).message)
      } finally {
        setLoading(false)
      }
    },
    [ask, directory],
  )
  useEffect(() => {
    setCommits(null)
    setError(null)
    void page(0)
  }, [page])
  if (error) return <p className="p-3 text-xs text-destructive">{isNotRepoError(error) ? t("peers.git.notRepo") : error}</p>
  if (!commits) return <div className="flex flex-1 items-center justify-center"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
      {commits.length === 0 ? <p className="p-3 text-center text-xs text-muted-foreground">{t("peers.git.noCommits")}</p> : null}
      {commits.map((c) => <CommitRow key={c.hash} commit={c} directory={directory} ask={ask} />)}
      {more ? (
        <Button variant="ghost" size="sm" disabled={loading} onClick={() => void page(commits.length)}>
          {loading ? <Loader2 className="size-3.5 animate-spin" /> : t("peers.git.loadMore")}
        </Button>
      ) : null}
    </div>
  )
}

/**
 * Git of a chat's folder on the paired desktop: the working changes (with each file's diff and
 * a commit box) and the commit log. It runs there; this side only asks, with the `control` grant.
 */
export function RemoteGitView({ peerId, directories, canCommit }: { peerId: string; directories: string[]; canCommit: boolean }) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<"changes" | "history">("changes")
  const [index, setIndex] = useState(0)
  const [nonce, setNonce] = useState(0)
  const ask = useCallback<Ask>((payload) => peersApi.request(peerId, payload), [peerId])
  const directory = directories[Math.min(index, directories.length - 1)]
  if (!directory) return <p className="p-6 text-center text-xs text-muted-foreground">{t("peers.git.noFolder")}</p>
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      <div className="flex items-center gap-1">
        {(["changes", "history"] as const).map((key) => (
          <Button key={key} size="sm" variant={tab === key ? "secondary" : "ghost"} className="h-7 text-xs" onClick={() => setTab(key)}>
            {t(`peers.git.tab_${key}`)}
          </Button>
        ))}
        {directories.length > 1 ? (
          <select value={index} onChange={(e) => setIndex(Number(e.target.value))} className="ml-2 h-7 min-w-0 flex-1 truncate rounded-md border bg-background px-1 text-xs">
            {directories.map((d, i) => <option key={d} value={i}>{d.split(/[\\/]/).filter(Boolean).pop() ?? d}</option>)}
          </select>
        ) : <span className="flex-1" />}
        <Button size="icon-sm" variant="ghost" className="size-7" onClick={() => setNonce((n) => n + 1)}>
          <RefreshCw className="size-3.5" />
          <span className="sr-only">{t("peers.git.refresh")}</span>
        </Button>
      </div>
      {tab === "changes"
        ? <Changes key={`${directory}:${nonce}`} directory={directory} ask={ask} canCommit={canCommit} />
        : <History key={`${directory}:${nonce}`} directory={directory} ask={ask} />}
    </div>
  )
}
