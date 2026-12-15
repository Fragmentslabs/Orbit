import sharp from 'sharp'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * cu_batch and read_back with the fake driver: what the tool returns to the model.
 * Electron, indicators and recording stay out (mocks) — what is checked is
 * the batch stopping at the first error and observing once only, at the end, without an image.
 */

vi.mock('electron', () => ({
  screen: { getDisplayMatching: () => ({ scaleFactor: 2 }) },
  shell: { openExternal: vi.fn() },
  app: { getPath: () => '/tmp', isPackaged: false },
  systemPreferences: {},
  desktopCapturer: {},
  BrowserWindow: class {},
  session: {},
}))
const busy = { other: null as string | null }
vi.mock('../computer/session', () => ({
  assertCanControl: () => {
    if (busy.other) throw new ComputerErrorForMock('busy', busy.other)
  },
  noteActivity: vi.fn(),
  noteEnhanced: vi.fn(),
  noteShotChanged: vi.fn(),
  isEnhanced: () => true,
  endActivity: vi.fn(),
  stopComputer: vi.fn(),
  getComputerActivity: () => [],
  setComputerStopHandler: vi.fn(),
  setComputerRestoreHandler: vi.fn(),
  disposeComputerSessions: vi.fn(),
}))
class ComputerErrorForMock extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'ComputerError'
  }
}
vi.mock('../computer/recording', () => ({ isRecording: () => false, noteRecordedAction: vi.fn(), markRecording: vi.fn(), startRecording: vi.fn(), stopRecording: vi.fn() }))
const settingsOverride = { pointer: 'directed' as 'directed' | 'global' }
vi.mock('../app-settings', async () => {
  const { DEFAULT_APP_SETTINGS } = await import('@shared/app-settings')
  return { getAppSettings: () => ({ ...DEFAULT_APP_SETTINGS, computer: { ...DEFAULT_APP_SETTINGS.computer, enabled: true, pointer: settingsOverride.pointer } }) }
})
vi.mock('../vision', () => ({ describeImage: vi.fn() }))
vi.mock('../video/video-gallery', () => ({ addVideoToGallery: vi.fn() }))

const { createFakeDriver } = await import('../computer/fake-driver')
const { setComputerDriver } = await import('../computer')
const { createComputerTools } = await import('./computer')

let png: Buffer
beforeAll(async () => {
  png = await sharp({ create: { width: 2000, height: 1600, channels: 3, background: '#ffffff' } }).png().toBuffer()
})

let driver: ReturnType<typeof createFakeDriver>
beforeEach(() => {
  settingsOverride.pointer = 'directed'
  driver = createFakeDriver(png)
  setComputerDriver(driver)
})

const call = async (tools: ReturnType<typeof createComputerTools>, name: string, args: unknown) =>
  (tools[name] as unknown as { execute: (a: unknown, o: unknown) => Promise<string> }).execute(args, { toolCallId: 'c1', messages: [], abortSignal: undefined })

describe('cu_batch', () => {
  it('runs the steps in order and observes only once, at the end, without loading the image', async () => {
    const tools = createComputerTools({ sessionId: 's1', modelVision: true })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    const out = await call(tools, 'cu_batch', {
      app: 'com.apple.TextEdit',
      steps: [
        { action: 'left_click', element: 2 },
        { action: 'type', text: 'oi' },
        { action: 'key', key: 'return' },
      ],
    })
    expect(out).toMatch(/^1\. Pressed element 2 .*\n2\. Typed 2 character\(s\).*\n3\. Pressed return\./)
    expect(out.match(/App: TextEdit/g)).toHaveLength(1)
    expect(out).toContain('Screenshot not loaded')
  })

  it('stops at the first failing step and says which ones did not run', async () => {
    const tools = createComputerTools({ sessionId: 's2', modelVision: true })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    const out = await call(tools, 'cu_batch', {
      app: 'com.apple.TextEdit',
      steps: [
        { action: 'left_click', element: 2 },
        { action: 'type', element: 3, text: 'secret' },
        { action: 'key', key: 'return' },
      ],
    })
    expect(out).toMatch(/2\. STOPPED — Error \(secureField\)/)
    expect(out).toContain('Steps 3–3 were not run')
    expect(driver.actions.some((a) => a.op === 'keys')).toBe(false)
  })
})

describe('read_back do cu_computer', () => {
  it('brings the tree as text; the image only with screenshot: true', async () => {
    const tools = createComputerTools({ sessionId: 's3', modelVision: true })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    const withoutImage = await call(tools, 'cu_computer', { action: 'left_click', app: 'com.apple.TextEdit', element: 2 })
    expect(withoutImage).toContain('Screenshot not loaded')
    const withImage = await call(tools, 'cu_computer', { action: 'left_click', app: 'com.apple.TextEdit', element: 2, screenshot: true })
    expect(withImage).not.toContain('Screenshot not loaded')
  })

  it('after a read observation, returns only what changed — with the same indexes', async () => {
    const tools = createComputerTools({ sessionId: 's4', modelVision: true })
    const full = await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    expect(full).toContain('Tree (4 elements)')
    const out = await call(tools, 'cu_computer', { action: 'left_click', app: 'com.apple.TextEdit', element: 2 })
    expect(out).toMatch(/Tree: changes since obs_\w+ \(3 other elements unchanged/)
    expect(out).toContain('~ 1 text area = "Olá 1"')
    // The button did not change: it does not show up in the tree again (only in the action summary).
    expect(out.split('<screen_content')[1]).not.toContain('button "Salvar"')
  })

  it('with no read observation in this loop, the whole tree comes back (the model has no basis for a diff)', async () => {
    const first = createComputerTools({ sessionId: 's5', modelVision: true })
    await call(first, 'cu_observe', { app: 'com.apple.TextEdit' })
    // Another loop (subagent, next turn) in the same session: it never read that observation.
    const other = createComputerTools({ sessionId: 's5', modelVision: true })
    const out = await call(other, 'cu_computer', { action: 'left_click', app: 'com.apple.TextEdit', element: 2 })
    expect(out).toContain('Tree (4 elements)')
  })

  it('the observation does not load the image by default', async () => {
    const tools = createComputerTools({ sessionId: 's6', modelVision: true })
    const out = await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    expect(out).toContain('Screenshot not loaded')
  })
})

describe('target by description (find)', () => {
  it('finds the element by its line text', async () => {
    const tools = createComputerTools({ sessionId: 'f1', modelVision: true })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    const out = await call(tools, 'cu_computer', { action: 'left_click', app: 'com.apple.TextEdit', find: { text: 'salvar' } })
    expect(out).toMatch(/^Pressed element 2 \(button "Salvar"\)/)
  })

  it('ambiguous is an error with the candidates, never the first of the list', async () => {
    driver.mutate = (tree) => {
      tree.nodes.push({ ...tree.nodes[3], id: 9, path: [0, 2], title: 'Salvar como…' })
    }
    const tools = createComputerTools({ sessionId: 'f2', modelVision: true })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    const out = await call(tools, 'cu_computer', { action: 'left_click', app: 'com.apple.TextEdit', find: { text: 'salv' } })
    expect(out).toContain('Error (ambiguous): 2 elements match "salv"')
    expect(driver.actions).toHaveLength(0)
    // The exact title breaks the tie.
    const exact = await call(tools, 'cu_computer', { action: 'left_click', app: 'com.apple.TextEdit', find: { text: 'Salvar' } })
    expect(exact).toMatch(/^Pressed element 2 /)
  })

  it('in a batch, the step after a click targets the new tree', async () => {
    // After the first click, the "Save" button becomes "Confirm" in the same place.
    driver.mutate = (tree, acted) => {
      if (acted >= 1) tree.nodes[3].title = 'Confirmar'
    }
    const tools = createComputerTools({ sessionId: 'f3', modelVision: true })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    const out = await call(tools, 'cu_batch', {
      app: 'com.apple.TextEdit',
      steps: [
        { action: 'left_click', element: 2 },
        // Index 2 was "Save": with the screen changed, it must not become a click on "Confirm".
        { action: 'left_click', element: 2 },
      ],
    })
    expect(out).toMatch(/2\. STOPPED — Error \(staleIndex\)/)
    const ok = await call(tools, 'cu_batch', {
      app: 'com.apple.TextEdit',
      steps: [
        { action: 'left_click', find: { text: 'confirmar' } },
        { action: 'left_click', find: { role: 'button', text: 'confirmar' } },
      ],
    })
    expect(ok).toMatch(/1\. Pressed element \d+ \(button "Confirmar"\)/)
    expect(ok).toMatch(/2\. Pressed element \d+ \(button "Confirmar"\)/)
  })
})

describe('expect', () => {
  it('waits for the state and confirms', async () => {
    const tools = createComputerTools({ sessionId: 'e1', modelVision: true })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    const out = await call(tools, 'cu_computer', { action: 'left_click', app: 'com.apple.TextEdit', element: 2, expect: { text: 'Olá 1' } })
    expect(out).toContain('✓ Verified ("Olá 1" on screen)')
  })

  it('when it does not come, it says it did not see it — and the batch stops there', async () => {
    const tools = createComputerTools({ sessionId: 'e2', modelVision: true })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    const out = await call(tools, 'cu_batch', {
      app: 'com.apple.TextEdit',
      steps: [
        { action: 'left_click', element: 2, expect: { text: 'Documento salvo', timeout: 0.5 } },
        { action: 'key', key: 'return' },
      ],
    })
    expect(out).toContain('✗ NOT verified after 0.5s ("Documento salvo" on screen)')
    expect(out).toContain('steps 2–2 were not run')
    expect(driver.actions.some((a) => a.op === 'keys')).toBe(false)
  })
})

const FAST = { verify: { pollMs: 20 } }
const pressesOf = () => driver.actions.filter((a) => a.op === 'element')
const mouseOf = () => driver.actions.filter((a) => a.op === 'mouse')

describe('structured expect', () => {
  it('element_appears / element_vanishes / label_matches verify against the live tree', async () => {
    const tools = createComputerTools({ sessionId: 'x1', modelVision: true, ...FAST })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    driver.changeAfterAction = false
    driver.mutate = (tree, acted) => {
      if (acted > 0) tree.nodes[3].title = 'Salvo'
    }
    const out = await call(tools, 'cu_computer', {
      action: 'left_click',
      app: 'com.apple.TextEdit',
      find: { role: 'button', text: 'Salvar' },
      expect: { element_appears: { role: 'button', text: 'Salvo' }, label_matches: { find: { role: 'button' }, equals: 'Salvo' } },
    })
    expect(out).toContain('✓ Verified')
    expect(out).toContain('"Salvo"')
    expect(out).toMatch(/\(delivery: accessibility · cursor and focus untouched · verified · \d+ ms\)/)
  })

  it('element_vanishes holds once the element is gone from the tree', async () => {
    const tools = createComputerTools({ sessionId: 'x2', modelVision: true, ...FAST })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    driver.changeAfterAction = false
    driver.mutate = (tree, acted) => {
      if (acted > 0) tree.nodes.splice(3, 1)
    }
    const out = await call(tools, 'cu_computer', {
      action: 'left_click',
      app: 'com.apple.TextEdit',
      find: { role: 'button', text: 'Salvar' },
      expect: { element_vanishes: { role: 'button', text: 'Salvar' } },
    })
    expect(out).toContain('✓ Verified')
    expect(out).toContain('no element matches any more')
  })

  it('without expect the result is the old one plus the delivery line, with no verification', async () => {
    const tools = createComputerTools({ sessionId: 'x3', modelVision: true })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    const out = await call(tools, 'cu_computer', { action: 'left_click', app: 'com.apple.TextEdit', element: 2 })
    expect(out).not.toContain('Verified')
    expect(out).toContain('not verified')
    expect(out).toContain('delivery: accessibility')
  })
})

describe('retry policy', () => {
  const aim = { action: 'left_click', app: 'com.apple.TextEdit', find: { role: 'button', text: 'Salvar' } }

  it('retries once through accessibility when nothing changed, and says so', async () => {
    const tools = createComputerTools({ sessionId: 'r1', modelVision: true, ...FAST })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    driver.changeAfterAction = false
    // The first press is swallowed; the second one lands.
    driver.mutate = (tree) => {
      if (pressesOf().length >= 2) tree.nodes[3].title = 'Salvo'
    }
    const out = await call(tools, 'cu_computer', { ...aim, expect: { element_appears: { text: 'Salvo' }, timeout: 0.5 } })
    expect(pressesOf()).toHaveLength(2)
    expect(out).toContain('✓ Verified')
    expect(out).toContain('attempt 2: re-observed, re-resolved the target and retried through accessibility')
    expect(out).toContain('attempt 2')
    expect(mouseOf()).toHaveLength(0)
  })

  it('never uses the real pointer when it is off, and reports the final failure honestly', async () => {
    const tools = createComputerTools({ sessionId: 'r2', modelVision: true, ...FAST })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    driver.changeAfterAction = false
    const out = await call(tools, 'cu_computer', { ...aim, expect: { text: 'Nunca', timeout: 0.5 } })
    expect(pressesOf()).toHaveLength(2)
    expect(mouseOf()).toHaveLength(0)
    expect(out).toContain('✗ NOT verified')
    expect(out).toContain('the real pointer is off')
    expect(out).toContain('may have taken effect')
  })

  it('falls back to the real pointer as the last step when the user enabled it, within the budget', async () => {
    settingsOverride.pointer = 'global'
    const tools = createComputerTools({ sessionId: 'r3', modelVision: true, retry: { hidMovesPerSession: 1 }, ...FAST })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    driver.changeAfterAction = false
    const first = await call(tools, 'cu_computer', { ...aim, expect: { text: 'Nunca', timeout: 0.5 } })
    expect(pressesOf()).toHaveLength(2)
    expect(mouseOf()).toHaveLength(1)
    expect(mouseOf()[0]).toMatchObject({ mode: 'global' })
    expect(first).toContain('used the real pointer')
    expect(first).toContain('the attempt budget (3) is spent')
    expect(first).toContain('delivery: HID pointer · moved the cursor · NOT verified')
    // The session's pointer budget (1) is spent: the next failing action stops after accessibility.
    driver.actions.length = 0
    const second = await call(tools, 'cu_computer', { ...aim, expect: { text: 'Nunca', timeout: 0.5 } })
    expect(mouseOf()).toHaveLength(0)
    expect(second).toContain('already moved the real pointer 1× (budget 1)')
  })

  it('never repeats typing or keys: they may already have happened', async () => {
    const tools = createComputerTools({ sessionId: 'r4', modelVision: true, ...FAST })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    driver.changeAfterAction = false
    const out = await call(tools, 'cu_computer', { action: 'type', app: 'com.apple.TextEdit', element: 1, text: 'abc', expect: { text: 'abc?', timeout: 0.5 } })
    expect(driver.actions.filter((a) => a.op === 'keys')).toHaveLength(1)
    expect(out).toContain('never repeated automatically')
  })

  it('does not repeat a click that changed the screen, even if the expectation is unmet', async () => {
    const tools = createComputerTools({ sessionId: 'r5', modelVision: true, ...FAST })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    const out = await call(tools, 'cu_computer', { ...aim, expect: { text: 'Nunca', timeout: 0.5 } })
    expect(pressesOf()).toHaveLength(1)
    expect(out).toContain('the screen did change after the action')
  })

  it('does not repeat a press the app did not confirm', async () => {
    const tools = createComputerTools({ sessionId: 'r6', modelVision: true, ...FAST })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    driver.changeAfterAction = false
    driver.elementResult = { done: 'press', action: 'AXPress', unconfirmed: true }
    const out = await call(tools, 'cu_computer', { ...aim, expect: { text: 'Nunca', timeout: 0.5 } })
    expect(pressesOf()).toHaveLength(1)
    expect(out).toContain('did not confirm the action in time')
  })

  it('a coordinate target is not guessed again', async () => {
    const tools = createComputerTools({ sessionId: 'r7', modelVision: true, ...FAST })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    driver.changeAfterAction = false
    const out = await call(tools, 'cu_computer', { action: 'left_click', app: 'com.apple.TextEdit', x: 100, y: 100, expect: { text: 'Nunca', timeout: 0.5 } })
    expect(out).toContain('x/y, which cannot be re-resolved')
  })

  it('in a batch, a step that stays unverified stops the rest', async () => {
    const tools = createComputerTools({ sessionId: 'r8', modelVision: true, ...FAST })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    driver.changeAfterAction = false
    const out = await call(tools, 'cu_batch', {
      app: 'com.apple.TextEdit',
      steps: [{ ...aim, expect: { text: 'Nunca', timeout: 0.5 } }, { action: 'key', key: 'return' }],
    })
    expect(out).toContain('✗ NOT verified')
    expect(out).toContain('steps 2–2 were not run')
    expect(driver.actions.some((a) => a.op === 'keys')).toBe(false)
    expect(out).toContain('(delivery:')
  })
})

describe('stability wait', () => {
  it('waits for a slow app to settle instead of reporting "nothing changed"', async () => {
    driver.changeAfterAction = false
    let actedAt = 0
    const act = driver.act
    driver.act = async (a, sig) => {
      if (a.op === 'element') actedAt = Date.now()
      return act(a, sig)
    }
    // The label only changes 550 ms after the click, and keeps changing for a while.
    driver.mutate = (tree) => {
      if (actedAt && Date.now() - actedAt > 550) tree.nodes[3].title = 'Salvo'
    }
    const tools = createComputerTools({ sessionId: 'st1', modelVision: true })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    const out = await call(tools, 'cu_computer', { action: 'left_click', app: 'com.apple.TextEdit', element: 3 })
    expect(out).not.toContain('Nothing changed')
    expect(out).toContain('Salvo')
  })
})

describe('stagnation brake', () => {
  it('three actions in a row with no change: tells it to stop and warns the caller', async () => {
    driver.changeAfterAction = false
    const onStall = vi.fn()
    const tools = createComputerTools({ sessionId: 't1', modelVision: true, onStall })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    const click = () => call(tools, 'cu_computer', { action: 'left_click', app: 'com.apple.TextEdit', element: 2 })
    expect(await click()).toContain('Nothing changed in the accessibility tree')
    await click()
    expect(await click()).toContain('STOP: 3 actions in a row changed nothing')
    expect(onStall).toHaveBeenCalledTimes(1)
  })
})

describe('one conversation controls at a time', () => {
  it('with another conversation controlling, the action becomes a clear error and nothing reaches the app', async () => {
    const tools = createComputerTools({ sessionId: 'b1', modelVision: true })
    await call(tools, 'cu_observe', { app: 'com.apple.TextEdit' })
    busy.other = 'Another Orbit conversation is controlling the computer right now (in Safari).'
    try {
      const out = await call(tools, 'cu_computer', { action: 'left_click', app: 'com.apple.TextEdit', element: 2 })
      expect(out).toContain('Another Orbit conversation is controlling')
      expect(driver.actions).toHaveLength(0)
    } finally {
      busy.other = null
    }
  })
})
