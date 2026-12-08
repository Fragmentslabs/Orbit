import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { StorageKeys, specialistProfileOf, type SendMessageInput, type SessionInfo } from '@shared/chat'

/**
 * Specialist profiles beyond the fragment: motion and design run a lean chat of their craft —
 * the profile is read from the session on disk, the prompt carries the craft, and the toolset
 * is the craft's tools only.
 */

const userData = path.join(os.tmpdir(), `orbit-profiles-test-${process.pid}`)

vi.mock('electron', () => ({
  app: { getPath: () => userData, getAppPath: () => userData, isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
  net: {},
  protocol: { handle: () => {}, registerSchemesAsPrivileged: () => {} },
  session: {},
  dialog: {},
  ipcMain: { handle: () => {}, on: () => {} },
}))

let profiles: typeof import('./index')
let storage: typeof import('../storage')
let prompts: typeof import('../prompts')
let tools: typeof import('../tools/index')

beforeAll(async () => {
  profiles = await import('./index')
  storage = await import('../storage')
  prompts = await import('../prompts')
  tools = await import('../tools/index')
})

afterAll(async () => {
  await fsp.rm(userData, { recursive: true, force: true })
})

function session(id: string, extra: Partial<SessionInfo> = {}): SessionInfo {
  return { id, title: 't', mode: 'chat', pinned: false, archived: false, folderId: null, createdAt: 1, updatedAt: 1, ...extra }
}

function input(sessionId: string, profile?: 'motion' | 'design'): SendMessageInput {
  return {
    sessionId,
    mode: 'chat',
    text: 'hi',
    providerId: 'p',
    modelId: 'm',
    options: profile ? { profile } : {},
  } as unknown as SendMessageInput
}

describe('specialistProfileOf', () => {
  it('reads both the fragment field and the profile field', () => {
    expect(specialistProfileOf(session('a', { fragment: true }))).toBe('fragment')
    expect(specialistProfileOf(session('b', { profile: 'motion' }))).toBe('motion')
    expect(specialistProfileOf(session('d', { profile: 'fragment' }))).toBe('fragment')
    expect(specialistProfileOf(session('c'))).toBeNull()
    expect(specialistProfileOf(null)).toBeNull()
  })
})

describe('profileOf', () => {
  it('is decided from the session on disk', async () => {
    await storage.writeJson(StorageKeys.session('s-motion'), session('s-motion', { profile: 'motion' }))
    await storage.writeJson(StorageKeys.session('s-design'), session('s-design', { profile: 'design' }))
    await storage.writeJson(StorageKeys.session('s-plain'), session('s-plain'))
    expect(await profiles.profileOf('s-motion')).toBe('motion')
    expect(await profiles.profileOf('s-design')).toBe('design')
    expect(await profiles.profileOf('s-plain')).toBeNull()
    expect(await profiles.profileOf('s-missing')).toBeNull()
  })

  it('leaves the options of a specialist turn lean', () => {
    const lean = profiles.restrictInput(
      { ...input('x'), options: { research: true, browser: true, subagents: true, plan: true, loop: true } } as SendMessageInput,
      'motion',
    )
    expect(lean.options.profile).toBe('motion')
    expect(lean.options.research).toBe(false)
    expect(lean.options.browser).toBe(false)
    expect(lean.options.subagents).toBe(false)
    expect(lean.options.plan).toBe(false)
    expect(lean.options.loop).toBeUndefined()
  })
})

describe('motion and design prompts', () => {
  it('carry the craft and are shorter than a general chat prompt', async () => {
    const motion = await prompts.buildSystemPrompt(input('s-motion', 'motion'))
    const design = await prompts.buildSystemPrompt(input('s-design', 'design'))
    const normal = await prompts.buildSystemPrompt(input('s-plain'))
    expect(motion).toContain('motion_write')
    expect(design).toContain('design_write')
    expect(motion.length).toBeLessThan(normal.length)
    expect(design.length).toBeLessThan(normal.length)
    expect(motion.toLowerCase()).not.toContain('memory')
  })
})

describe('motion and design toolsets', () => {
  it('give a motion chat motion tools and no design tools', () => {
    const names = Object.keys(tools.buildToolSet(input('s-motion', 'motion'), null))
    expect(names).toContain('motion_write')
    expect(names.some((n) => n.startsWith('design_'))).toBe(false)
    expect(names).not.toContain('bash')
  })

  it('give a design chat design tools and no motion tools', () => {
    const names = Object.keys(tools.buildToolSet(input('s-design', 'design'), null))
    expect(names).toContain('design_write')
    expect(names.some((n) => n.startsWith('motion_'))).toBe(false)
  })
})

describe('design chat in a project', () => {
  const ctx = { sessionId: 's-design', directory: userData, extraDirectories: [], abort: new AbortController().signal }

  it('reads the project (read-only) when the chat has a working folder', () => {
    const names = Object.keys(tools.buildToolSet(input('s-design', 'design'), ctx))
    for (const name of ['read', 'grep', 'glob', 'ls', 'code_search', 'code_outline', 'design_write']) expect(names).toContain(name)
    // Looking, never touching: the screens go on canvases.
    for (const name of ['write', 'edit', 'bash']) expect(names).not.toContain(name)
  })

  it('has no project tools without a working folder, and the prompt tells it to ground in the project', async () => {
    const names = Object.keys(tools.buildToolSet(input('s-design', 'design'), null))
    expect(names).not.toContain('read')
    const design = await prompts.buildSystemPrompt(input('s-design', 'design'))
    expect(design).toContain('GROUND IN THE PROJECT FIRST')
  })
})

describe('an orchestra worker', () => {
  const ctx = { sessionId: 'w1', directory: userData, extraDirectories: [], abort: new AbortController().signal }
  const worker = (): SendMessageInput =>
    ({ ...input('w1'), mode: 'code', directory: userData, orchestrationRole: 'worker' }) as SendMessageInput
  const main = (): SendMessageInput => ({ ...input('m1'), mode: 'code', directory: userData }) as SendMessageInput

  it('has the tools a normal chat uses to do the work', () => {
    const names = new Set(Object.keys(tools.buildToolSet(worker(), ctx)))
    for (const name of [
      'design_write', 'design_edit', 'design_delete', 'slides_write', 'piece_export',
      'create_document', 'create_artifact', 'run_tools', 'chat_search',
    ]) expect(names, name).toContain(name)
  })

  it('misses only what needs the person or acts on the whole conversation', () => {
    const w = new Set(Object.keys(tools.buildToolSet(worker(), ctx)))
    const m = Object.keys(tools.buildToolSet(main(), ctx))
    const missing = m.filter((n) => !w.has(n))
    // What is missing is proposals only a card applies, the user's identity, scheduling, the
    // sidebar and the visible browser panel — plus the one tool whose job is to open a tab.
    // Nothing that produces a piece, a document, an image or an artifact may be on the list.
    const producers = /^(design_|slides_|motion_|piece_|create_(document|artifact)|image_|svg_|docx_|pdf_|fragment_|artifact_)/
    expect(missing.filter((n) => producers.test(n) && n !== 'motion_preview')).toEqual([])
    expect(missing).toContain('set_user_name')
    expect(missing).toContain('routines_manage')
  })

  it('the worker prompt carries the pieces contract and the id-reporting rule', async () => {
    const prompt = await prompts.buildSystemPrompt(worker())
    expect(prompt).toContain('PIECES AS A WORKER')
    expect(prompt).toContain('ORBIT PIECES IN CODE MODE')
  })

  it('the orchestrator suggests design canvases for visual deliverables, without forbidding anything', async () => {
    const { ORCHESTRATOR_PLAN_PROMPT } = await import('../prompts')
    expect(ORCHESTRATOR_PLAN_PROMPT).toContain('design_write')
    expect(ORCHESTRATOR_PLAN_PROMPT).toContain('unless the user asked for something else')
  })
})

describe('turn blocks', () => {
  it('tell a motion chat with no composition to create one, then list what exists', async () => {
    expect(await profiles.profileTurnBlock('motion', 'blank')).toContain('motion_write')
    const dir = (await import('../tools/motion')).motionPiecesDir('with-pieces')
    await fsp.mkdir(path.join(dir, 'logo-intro'), { recursive: true })
    expect(await profiles.profileTurnBlock('motion', 'with-pieces')).toContain('logo-intro')
  })

  it('adds what the person has on screen in the Motion and Design tabs', async () => {
    const views = await import('../artifacts/view-state')
    views.reportView({ ref: { kind: 'motion', id: 'mv_9' }, state: { selected: 'Title', playhead: 'frame 12 of 90' } })
    views.reportView({ ref: { kind: 'design', id: 'd_9' }, state: { 'active artboard': 'Main.html' } })
    const motion = await profiles.profileTurnBlock('motion', 'blank')
    const design = await profiles.profileTurnBlock('design', 'blank')
    expect(motion).toContain('- selected: Title')
    expect(motion).toContain('- playhead: frame 12 of 90')
    expect(design).toContain('- active artboard: Main.html')
    expect(motion).not.toContain('Main.html')
    views.clearViews()
    expect(await profiles.profileTurnBlock('motion', 'blank')).not.toContain('Title')
  })

  it('does the same for design', async () => {
    expect(await profiles.profileTurnBlock('design', 'blank')).toContain('design_write')
    const dir = (await import('../tools/design')).designPiecesDir('with-pieces')
    await fsp.mkdir(path.join(dir, 'landing'), { recursive: true })
    expect(await profiles.profileTurnBlock('design', 'with-pieces')).toContain('landing')
  })
})
