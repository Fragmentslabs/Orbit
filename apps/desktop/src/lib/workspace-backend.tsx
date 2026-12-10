import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react"
import { peersApi } from "@/src/lib/ipc"
import { setWorkspaceInvoker, type WorkspaceInvoke } from "@/src/lib/workspace-invoker"
import { useBranchStore } from "@/src/stores/branch-store"

/**
 * Where the folders panel reads from: this computer's disk (the default) or the folders of ONE chat
 * on a paired desktop. The panel is the same screen in both cases — it asks its questions through
 * `useWorkspaceInvoke`, which sends them to the local IPC or over the peers connection, and the
 * other machine answers with the very same shapes (electron/lib/peers/workspace-rpc.ts).
 */
export interface RemoteWorkspace {
  peerId: string
  /** The chat's id on its own machine (not namespaced). */
  sessionId: string
}

const WorkspaceBackendContext = createContext<RemoteWorkspace | null>(null)

export function WorkspaceBackendProvider({ value, children }: { value: RemoteWorkspace; children: ReactNode }) {
  const { peerId, sessionId } = value
  // The branch store reads through the global channel: it follows the panel on screen, and what
  // it cached for the other machine (the same path may exist on both) is dropped on each switch.
  useEffect(() => {
    useBranchStore.getState().reset()
    setWorkspaceInvoker(remoteInvoker({ peerId, sessionId }))
    return () => {
      useBranchStore.getState().reset()
      setWorkspaceInvoker(null)
    }
  }, [peerId, sessionId])
  return <WorkspaceBackendContext.Provider value={value}>{children}</WorkspaceBackendContext.Provider>
}

/** The paired desktop the panel reads from, or null on this computer. */
export function useRemoteWorkspace(): RemoteWorkspace | null {
  return useContext(WorkspaceBackendContext)
}

/** The channels a paired desktop answers, by the request that carries them. */
const REMOTE_FS = new Set(["fs:readdir", "fs:readFile", "fs:readFileAsDataUrl", "fs:markdownImages", "fs:listFilesRecursive"])
const REMOTE_GIT = new Set([
  "git:repos",
  "git:log",
  "git:showFile",
  "git:status",
  "git:workingNumstat",
  "git:workingDiff",
  "git:diffWorkingFile",
  "git:showCommitDiff",
  "git:branches",
  "git:checkout",
  "git:createBranch",
  "git:init",
  "git:commitAll",
  "git:branchInfo",
  "git:pull",
  "git:push",
])

/** What a channel answers on a machine that does not serve it: the screens already handle `ok: false`. */
const UNAVAILABLE = { ok: false as const, error: "Not available on another desktop", error_code: "remote_unavailable" }

export function remoteInvoker(remote: RemoteWorkspace): WorkspaceInvoke {
  return async (channel, ...args) => {
    const type = REMOTE_FS.has(channel) ? "ws:fs" : REMOTE_GIT.has(channel) ? "ws:git" : null
    if (!type) return UNAVAILABLE
    try {
      return await peersApi.request(remote.peerId, { type, sessionId: remote.sessionId, channel, args })
    } catch (err) {
      return { ok: false as const, error: (err as Error).message }
    }
  }
}

/** `ipcRenderer.invoke` for the panel's own channels, aimed at the machine whose folders are on screen. */
export function useWorkspaceInvoke(): WorkspaceInvoke {
  const remote = useRemoteWorkspace()
  const peerId = remote?.peerId
  const sessionId = remote?.sessionId
  return useMemo(
    () =>
      peerId && sessionId
        ? remoteInvoker({ peerId, sessionId })
        : (channel, ...args) => window.ipcRenderer.invoke(channel, ...args),
    [peerId, sessionId],
  )
}
