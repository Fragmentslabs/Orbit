import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Archive, ArchiveRestore, Ellipsis, Folder, Pencil, Pin, PinOff, Trash2 } from "lucide-react"
import type { SessionInfo } from "@shared/chat"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/alert-dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { RenameDialog } from "@/src/components/chat-header"
import { remoteIdOf, useRemoteSessionActions } from "@/src/hooks/use-remote-session-actions"
import { FolderSelector } from "@/src/components/folder-selector"
import { folderLabel } from "@/src/lib/folder-label"
import { RemoteWorktreeSelector } from "@/src/components/peers/remote-worktree-selector"
import { RemoteBranchSelector } from "@/src/components/peers/remote-branch-selector"

/**
 * What a chat of another desktop adds to the right of the header: the chat menu. It needs the
 * peer's `control` grant, the same one the sidebar rows ask for.
 */
export function RemoteChatHeaderExtras({ peerId, session }: { peerId: string; session: SessionInfo }) {
  const { t } = useTranslation()
  const { canAct, togglePin, toggleArchive, rename, remove } = useRemoteSessionActions(peerId, session)
  const [renaming, setRenaming] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // The working folders and branch sit next to the title (RemoteChatWorkspace), as at home.

  return (
    <>
      {canAct ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" className="size-6 shrink-0" />}>
              <Ellipsis className="size-3.5" />
              <span className="sr-only">{t("header.options")}</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-40">
              <DropdownMenuItem onClick={togglePin}>
                {session.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />}
                {session.pinned ? t("sidebar.session.unpin") : t("header.pin")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setRenaming(true)}>
                <Pencil className="size-4" />
                {t("header.rename")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={toggleArchive}>
                {session.archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
                {session.archived ? t("sidebar.session.unarchive") : t("header.archive")}
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="size-4" />
                {t("header.delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <RenameDialog open={renaming} onOpenChange={setRenaming} initialValue={session.title} onSubmit={rename} />
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={t("sidebar.session.deleteTitle")}
            description={t("sidebar.session.deleteDescription", { title: session.title || "…" })}
            confirmLabel={t("sidebar.session.confirmDelete")}
            destructive
            onConfirm={remove}
          />
        </>
      ) : null}
    </>
  )
}

function Chip({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <span className="flex min-w-0 max-w-32 items-center gap-1 rounded-md bg-muted/60 px-1.5 py-0.5 text-[11px] text-muted-foreground">
      {icon}
      <span className="truncate">{label}</span>
    </span>
  )
}

/**
 * The working folder and branch of a code chat on another desktop, right after the title — the
 * place and the look of the local header. They belong to that machine: the folder can be changed
 * with the `control` grant (from this computer's own screen only, where the picker is bound to
 * that machine); the branch and worktree selectors read and ask it over the connection.
 */
export function RemoteChatWorkspace({ peerId, session, editable }: { peerId: string; session: SessionInfo; editable: boolean }) {
  const { canAct, request } = useRemoteSessionActions(peerId, session)
  if (session.mode !== "code") return null
  const folders = session.directory ? [session.directory, ...(session.extraDirectories ?? [])] : []
  if (folders.length === 0) return null
  const directory = session.directory
  return (
    <div className="hidden min-w-0 items-center gap-1 @xl:flex" title={folders.join("\n")}>
      {directory && canAct ? <RemoteWorktreeSelector peerId={peerId} session={session} /> : null}
      {directory ? <RemoteBranchSelector peerId={peerId} directory={directory} canAct={canAct} /> : null}
      {editable && canAct ? (
        <FolderSelector
          folders={folders}
          compact
          onFoldersChange={(next) => {
            if (!next[0]) return
            void request({ type: "sessions:set-directory", sessionId: remoteIdOf(session.id), directory: next[0], extraDirectories: next.slice(1) })
          }}
        />
      ) : (
        <>
          {folders.slice(0, 3).map((folder) => (
            <Chip key={folder} icon={<Folder className="size-3" />} label={folderLabel(folder)} />
          ))}
          {folders.length > 3 ? <span className="text-[11px] text-muted-foreground">+{folders.length - 3}</span> : null}
        </>
      )}
    </div>
  )
}
