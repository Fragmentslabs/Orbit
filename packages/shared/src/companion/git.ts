/** Git of a chat folder (branches, status, diff, log, commit, sync) and its worktrees. */

import type { CreateWorktreeResult, WorktreeList } from '../worktrees'

/** Local branches of the working folder + the current one. */
export interface ListBranchesRequest {
  type: 'git:branches'
  directory: string
}

export interface BranchesResponse {
  branches: string[]
  current: string
}

/** Switches the branch. It fails (with the git message) if there is a pending change
 *  that the checkout would overwrite — the same behavior as the desktop. */
export interface CheckoutBranchRequest {
  type: 'git:checkout'
  directory: string
  branch: string
}

/** Status of a changed file in the working tree (`git status`). */
export type GitChangeStatus = 'added' | 'modified' | 'deleted' | 'untracked' | 'renamed'

export interface GitChangedFile {
  /** Path relative to the repo ('/' separator). */
  path: string
  status: GitChangeStatus
  /** Lines added/removed against HEAD. Absent for binary files. */
  added?: number
  deleted?: number
}

/** Changed files of the working folder, with the +/- counts of the desktop's Changes view. */
export interface GitStatusRequest {
  type: 'git:status'
  directory: string
}

export interface GitStatusResponse {
  files: GitChangedFile[]
  /** Current branch ('' when HEAD is detached). */
  branch: string
}

/** Unified diff of one file against HEAD, or of the whole working tree when `path` is omitted. */
export interface GitDiffRequest {
  type: 'git:diff'
  directory: string
  path?: string
}

export interface GitDiffResponse {
  patch: string
  /** The patch was cut at the size cap the phone can render. */
  truncated?: boolean
}

/** Creates and switches to a new branch (`git checkout -b`). Fails with the git message. */
export interface CreateBranchRequest {
  type: 'git:create-branch'
  directory: string
  branch: string
}

/** A commit of the log, as the desktop's Commits tab lists it. */
export interface GitCommit {
  hash: string
  author: string
  /** ISO date */
  date: string
  message: string
  body: string
  files: { status: 'added' | 'modified' | 'deleted' | 'renamed'; path: string }[]
  /** Branches and tags pointing exactly at this commit. */
  refs: string[]
  /** Already on the default branch. */
  onDefault: boolean
  /** Already on the remote (reachable from the upstream). */
  pushed: boolean
}

/** One page (30) of the commit log; `skip` pages forward. */
export interface GitLogRequest {
  type: 'git:log'
  directory: string
  skip?: number
}

export interface GitLogResponse {
  commits: GitCommit[]
  hasMore: boolean
}

/** Patch a commit introduced in one file. */
export interface GitCommitDiffRequest {
  type: 'git:commit-diff'
  directory: string
  hash: string
  path: string
}

/** Where the branch stands: remote, upstream, commits ahead/behind the default branch, dirty tree. */
export interface GitInfoRequest {
  type: 'git:info'
  directory: string
}

export interface GitInfoResponse {
  /** The folder is inside a git work tree; false = nothing else here is meaningful. */
  isRepo: boolean
  current: string | null
  defaultBranch: string | null
  ahead: number
  behind: number
  upstream: string | null
  hasRemote: boolean
  dirty: boolean
}

/** Stages everything and commits it (`git add -A` + `git commit -m`), like the desktop. */
export interface GitCommitRequest {
  type: 'git:commit'
  directory: string
  message: string
}

/** `git init` in a folder that is not a repository yet (a no-op when it already is one). */
export interface GitInitRequest {
  type: 'git:init'
  directory: string
}

export interface GitPullRequest {
  type: 'git:pull'
  directory: string
}

export interface GitPushRequest {
  type: 'git:push'
  directory: string
}

/** Answer of pull/push: a failure keeps the git message and a kind the app words by itself. */
export interface GitSyncResponse {
  ok: boolean
  created?: boolean
  message?: string
  kind?: 'auth' | 'noUpstream' | 'noRemote' | 'other'
}

export interface WorktreeListRequest {
  type: 'worktree:list'
  /** A folder of the repository (the chat's). */
  folder: string
}

/** null when the folder is not inside a git repository. */
export type WorktreeListResponse = WorktreeList | null

export interface WorktreeCreateRequest {
  type: 'worktree:create'
  folder: string
  name: string
  /** Base branch; `@remote` = the origin's default branch after a fetch. */
  base?: string
}

export type WorktreeCreateResponse = CreateWorktreeResult

export interface WorktreeRemoveRequest {
  type: 'worktree:remove'
  folder: string
  path: string
  deleteBranch?: boolean
}
