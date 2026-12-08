/** Chat folders, the sidebar organizer, the folder picker and project folder status. */

import type { SessionMode } from '../chat'

export interface ListFoldersRequest {
  type: 'folders:list'
}

export interface CreateFolderRequest {
  type: 'folders:create'
  mode: SessionMode
  name: string
}

export interface RenameFolderRequest {
  type: 'folders:rename'
  folderId: string
  name: string
}

export interface PinFolderRequest {
  type: 'folders:pin'
  folderId: string
  pinned: boolean
}

/** Archives/unarchives the folder. Its chats follow the state — the same
 *  cascade as the desktop's toggleFolderArchive. */
export interface ArchiveFolderRequest {
  type: 'folders:archive'
  folderId: string
  archived: boolean
}

export interface DeleteFolderRequest {
  type: 'folders:delete'
  folderId: string
}

/** Reorganizes the sidebar: merges duplicate folders of the same project and collects
 *  loose code chats into the project folder. It runs in the desktop
 *  renderer (the map of automatic folders lives in its localStorage), so the
 *  companion-server only forwards the request. */
export interface OrganizeSidebarRequest {
  type: 'sidebar:organize'
}

/** Lists subdirectories of a path of the DESKTOP (folder picker of the app). */
export interface ListDirsRequest {
  type: 'fs:list-dirs'
  /** Absolute path on the desktop — absent = the user's home. */
  path?: string
  /** Also list the folders whose name starts with a dot (the phone never asks). */
  hidden?: boolean
}

export interface ListDirsResponse {
  /** Listed path (resolved). */
  path: string
  /** Parent directory, or null if it is already the root. */
  parent: string | null
  /** Visible subdirectories (no hidden ones). */
  dirs: { name: string; path: string }[]
  /** The user's home on that machine, for a shortcut (desktop pickers; the phone ignores it). */
  home?: string
  /** Where the tree starts on that machine: `/`, the drives or the mounted volumes. */
  roots?: { name: string; path: string }[]
}

/** Whether a folder was already analyzed by /init, and whether an analysis is running. */
export interface FolderInitStatusRequest {
  type: 'folders:init-status'
  directory: string
}

export interface FolderInitStatusResponse {
  directory: string
  initialized: boolean
  running: boolean
}

/** What the project card needs to know about a folder: git state and the remote. */
export interface FolderGitInfoRequest {
  type: 'folders:git-info'
  directory: string
}

export interface FolderGitInfoResponse {
  directory: string
  /** The folder exists on the desktop and is a directory. */
  exists: boolean
  isRepo: boolean
  hasCommits: boolean
  /** URL of `origin` (or the first remote); null when the repo has none. */
  remoteUrl: string | null
  branch: string
}

/** Creates the GitHub repository for the folder, sets `origin` and pushes. The token never
 *  leaves the desktop: it comes from the git credential helper or from `gh`. */
export interface FolderCreateRemoteRequest {
  type: 'folders:create-remote'
  directory: string
  name: string
  isPrivate: boolean
}

/** Mirrors CreateRepoResult of the desktop (electron/lib/github-repo.ts). */
export type FolderCreateRemoteResponse =
  | { ok: true; url: string; fullName: string; pushed: boolean }
  | {
      ok: false
      kind: 'noCredential'
      hint: 'ghMissing' | 'ghOther'
    }
  | { ok: false; kind: 'auth' | 'nameTaken' | 'invalidName' | 'noCommits' | 'other'; message: string }
