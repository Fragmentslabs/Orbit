/**
 * The channel the folders panel's STORES use (a store has no React context to read the backend
 * from). `WorkspaceBackendProvider` points it at a paired desktop while its panel is on screen
 * and back at this computer when it leaves.
 */
export type WorkspaceInvoke = (channel: string, ...args: unknown[]) => Promise<unknown>

const local: WorkspaceInvoke = (channel, ...args) => window.ipcRenderer.invoke(channel, ...args)

let current: WorkspaceInvoke = local

export function setWorkspaceInvoker(next: WorkspaceInvoke | null): void {
  current = next ?? local
}

export const invokeWorkspace: WorkspaceInvoke = (channel, ...args) => current(channel, ...args)
