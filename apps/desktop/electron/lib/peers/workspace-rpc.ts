import fsp from 'node:fs/promises'
import path from 'node:path'
import { listDirEntries, readTextFile } from '../fs-read'
import { discoverWorkspaceRepos } from '../git-repos'
import { workspaceIndex } from '../workspace-search'
import {
  commitAll,
  getBranchInfo,
  getCommitFileDiff,
  getFileAtCommit,
  getGitLog,
  getGitStatus,
  getWorkingDiff,
  getWorkingFileDiff,
  getWorkingNumstat,
  initRepo,
  pullRepo,
  pushRepo,
  runGit,
} from '../git'
import { isValidBranchName } from '../companion-git'
import { inside, isDeniedName } from './fs-access'

/**
 * The file panel's reads, for a paired desktop that has the chat's folders on screen.
 *
 * The folders panel of the app talks to the disk through a handful of IPC channels (`fs:readdir`,
 * `git:status`, ...). Instead of a second, simplified viewer, the other machine's panel runs the
 * SAME screen and these channels travel over the connection — this file is their answer.
 *
 * Reading only. Every path is resolved through `realpath` and must stay inside the folders of
 * the chat named in the request (the roots come from this machine's own record of that chat),
 * and the secrets fs-access.ts hides (`.env*`, keys, credential folders, `.git` internals) are
 * left out of listings and refused when asked for by name.
 */

export const WORKSPACE_FS_CHANNELS: ReadonlySet<string> = new Set(['fs:readdir', 'fs:readFile', 'fs:readFileAsDataUrl', 'fs:markdownImages', 'fs:listFilesRecursive'])
export const WORKSPACE_GIT_CHANNELS: ReadonlySet<string> = new Set([
  'git:repos',
  'git:log',
  'git:showFile',
  'git:status',
  'git:workingNumstat',
  'git:workingDiff',
  'git:diffWorkingFile',
  'git:showCommitDiff',
  // The branch footer and the sync buttons of the same panel (they need the `control` grant, like the rest of `ws:git`).
  'git:branches',
  'git:checkout',
  'git:createBranch',
  'git:init',
  'git:commitAll',
  'git:branchInfo',
  'git:pull',
  'git:push',
])

const MAX_BINARY = 10 * 1024 * 1024
const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
}
const MAX_MARKDOWN_IMAGES = 50

class Refused extends Error {}

async function realRoots(roots: string[]): Promise<string[]> {
  const out: string[] = []
  for (const r of roots) out.push(await fsp.realpath(r).catch(() => path.resolve(r)))
  return out
}

/** The real path of `target`, if it is a root or inside one and crosses no secret on the way. */
async function resolveGuarded(roots: string[], target: unknown): Promise<string> {
  if (typeof target !== 'string' || !target || target.includes('\0') || !path.isAbsolute(target)) throw new Refused('invalid_path')
  const real = await fsp.realpath(target).catch(() => null)
  if (!real) throw new Refused('not_found')
  for (const root of roots) {
    if (!inside(root, real)) continue
    const rel = path.relative(root, real).split(path.sep).filter(Boolean)
    if (rel.some(isDeniedName)) throw new Refused('denied')
    return real
  }
  throw new Refused('denied')
}

/** A relative path inside a repository: no way out, no secret. */
function cleanRel(rel: unknown): string {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || path.isAbsolute(rel)) throw new Refused('invalid_path')
  const parts = rel.replace(/\\/g, '/').split('/').filter((s) => s && s !== '.')
  if (parts.some((s) => s === '..')) throw new Refused('invalid_path')
  if (parts.some(isDeniedName)) throw new Refused('denied')
  return parts.join('/')
}

const hasSecret = (rel: string): boolean => rel.replace(/\\/g, '/').split('/').some(isDeniedName)

/** Drops from a unified patch the files whose path crosses a secret. */
function stripDeniedFromPatch(patch: string): string {
  return patch
    .split(/(?=^diff --git )/m)
    .filter((chunk) => {
      const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(chunk)
      return !m || !(hasSecret(m[1]) || hasSecret(m[2]))
    })
    .join('')
}

function ok(error: unknown) {
  return { ok: false as const, error: error instanceof Refused ? error.message : (error as Error).message }
}

export async function runWorkspaceRequest(rawRoots: string[], channel: string, args: unknown[]): Promise<unknown> {
  const roots = await realRoots(rawRoots)
  const [a, b, c, d] = args
  try {
    switch (channel) {
      case 'fs:readdir': {
        const dir = await resolveGuarded(roots, a)
        const entries = (await listDirEntries(dir)).filter((e) => !isDeniedName(e.name))
        return { ok: true, entries }
      }
      case 'fs:listFilesRecursive': {
        // The `@` palette's file list: the shared index of that folder, minus anything that crosses a secret.
        const dir = await resolveGuarded(roots, a)
        const index = await workspaceIndex(dir)
        return { ok: true, files: index.files.filter((f) => !hasSecret(f)) }
      }
      case 'fs:readFile':
        return await readTextFile(await resolveGuarded(roots, a))
      case 'fs:readFileAsDataUrl': {
        const file = await resolveGuarded(roots, a)
        const mime = IMAGE_MIME[path.extname(file).toLowerCase()]
        if (!mime) return { error: 'Not an image' }
        const stat = await fsp.stat(file)
        if (stat.size > MAX_BINARY) return { error: 'File too large' }
        return { dataUrl: `data:${mime};base64,${(await fsp.readFile(file)).toString('base64')}` }
      }
      case 'fs:markdownImages': {
        const markdown = await resolveGuarded(roots, a)
        const dir = path.dirname(markdown)
        const out: Record<string, string> = {}
        const sources = Array.isArray(b) ? b.filter((s): s is string => typeof s === 'string') : []
        for (const src of sources.slice(0, MAX_MARKDOWN_IMAGES)) {
          let rel = src
          try {
            rel = decodeURI(src)
          } catch {
            /* a stray % — try it as it came */
          }
          const mime = IMAGE_MIME[path.extname(rel).toLowerCase()]
          if (!mime) continue
          try {
            const file = await resolveGuarded(roots, path.resolve(dir, rel))
            const stat = await fsp.stat(file)
            if (!stat.isFile() || stat.size > MAX_BINARY) continue
            out[src] = `data:${mime};base64,${(await fsp.readFile(file)).toString('base64')}`
          } catch {
            /* missing or out of bounds: stays as it was */
          }
        }
        return out
      }
      case 'git:repos': {
        const wanted = Array.isArray(a) ? a : [a]
        const checked: string[] = []
        for (const r of wanted) checked.push(await resolveGuarded(roots, r))
        return { ok: true, repos: await discoverWorkspaceRepos(checked) }
      }
      case 'git:log':
        return await getGitLog(await resolveGuarded(roots, a), typeof b === 'number' ? b : 0)
      case 'git:showFile':
        return await getFileAtCommit(await resolveGuarded(roots, a), String(b), cleanRel(c), d === true)
      case 'git:status': {
        const result = await getGitStatus(await resolveGuarded(roots, a))
        return result.ok ? { ...result, entries: result.entries.filter((e) => !hasSecret(e.path)) } : result
      }
      case 'git:workingNumstat': {
        const result = await getWorkingNumstat(await resolveGuarded(roots, a))
        return result.ok
          ? { ...result, stats: Object.fromEntries(Object.entries(result.stats).filter(([rel]) => !hasSecret(rel))) }
          : result
      }
      case 'git:workingDiff': {
        const result = await getWorkingDiff(await resolveGuarded(roots, a))
        return result.ok ? { ...result, patch: stripDeniedFromPatch(result.patch) } : result
      }
      case 'git:diffWorkingFile':
        return await getWorkingFileDiff(await resolveGuarded(roots, a), cleanRel(b))
      case 'git:showCommitDiff':
        return await getCommitFileDiff(await resolveGuarded(roots, a), String(b), cleanRel(c))
      case 'git:branches': {
        const repo = await resolveGuarded(roots, a)
        const [list, current] = await Promise.all([
          runGit(repo, ['branch', '--list', '--format=%(refname:short)']),
          runGit(repo, ['branch', '--show-current']),
        ])
        return { ok: true, branches: list.stdout.trim().split('\n').filter(Boolean), current: current.stdout.trim() }
      }
      case 'git:checkout':
      case 'git:createBranch': {
        const repo = await resolveGuarded(roots, a)
        const branch = typeof b === 'string' ? b.trim() : ''
        if (!isValidBranchName(branch)) throw new Refused('Invalid branch name')
        await runGit(repo, channel === 'git:checkout' ? ['checkout', branch] : ['checkout', '-b', branch])
        return { ok: true }
      }
      case 'git:init':
        return await initRepo(await resolveGuarded(roots, a))
      case 'git:commitAll':
        return await commitAll(await resolveGuarded(roots, a), String(b ?? ''))
      case 'git:branchInfo':
        return { ok: true, info: await getBranchInfo(await resolveGuarded(roots, a)) }
      case 'git:pull':
        return await pullRepo(await resolveGuarded(roots, a))
      case 'git:push':
        return await pushRepo(await resolveGuarded(roots, a))
      default:
        throw new Refused('unknown_channel')
    }
  } catch (err) {
    return ok(err)
  }
}
