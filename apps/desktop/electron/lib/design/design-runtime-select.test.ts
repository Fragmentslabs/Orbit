// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest'
import { DESIGN_RUNTIME } from './design-runtime'

/**
 * Selection by LEVEL: a click lands on the top level (or on the sibling level of what is
 * selected), a double click goes one level deeper, Ctrl/⌘ goes straight to the deepest.
 * Structural only — no layout is needed, so jsdom is enough.
 */

const PAGE = `
<main id="page">
  <section id="row">
    <div id="A" class="col"><div id="a1" class="card"><h3 id="h1">title one</h3><p id="p1">text</p></div><div id="a2" class="card"><h3 id="h2">title two</h3></div></div>
    <div id="B" class="col"><div id="b1" class="card"><h3 id="h3">title three</h3></div></div>
  </section>
  <section id="foot"><div id="f1"><span id="s1">x</span></div></section>
</main>`

let selected: string | null = null
let group: string[] = []

const byId = (id: string) => document.getElementById(id) as HTMLElement

const nameOf = (path: number[] | null) => {
  if (!path) return null
  let node: Element = document.body
  for (const index of path) node = node.children[index]
  return node.id
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 15))
const pause = () => new Promise((resolve) => setTimeout(resolve, 420)) // past the double-click window

const fire = (type: string, el: Element, init: MouseEventInit = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }))

/** A press-and-release on `el`, the way the runtime sees it (pointer events, then the click). */
const click = async (id: string, init: MouseEventInit = {}) => {
  const el = byId(id)
  fire('pointerdown', el, init)
  fire('pointerup', el, init)
  fire('click', el, init)
  await settle()
}

const doubleClick = async (id: string) => {
  await click(id)
  const el = byId(id)
  fire('pointerdown', el)
  fire('pointerup', el)
  fire('click', el)
  fire('dblclick', el)
  await settle()
}

const key = async (init: KeyboardEventInit) => {
  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
  await settle()
}

const reset = async () => {
  document.body.innerHTML = PAGE
  // A click on nothing clears the selection (after the double-click window of the previous test).
  await pause()
  fire('pointerdown', document.body)
  fire('click', document.body)
  await settle()
  selected = null
  group = []
}

beforeAll(() => {
  document.body.innerHTML = PAGE
  window.addEventListener('message', (e: MessageEvent) => {
    const m = e.data
    if (!m || m.source !== 'orbit-design' || m.type !== 'select') return
    selected = nameOf(m.path)
    group = (m.group as number[][]).map((p) => nameOf(p) as string)
  })
  new Function(DESIGN_RUNTIME)()
})

describe('design runtime — selection by level', () => {
  it('a click with nothing selected takes the top level, walking through the single-child wrapper', async () => {
    await reset()
    await click('h1')
    // <main> holds a single element, so the top level is its children: the sections.
    expect(selected).toBe('row')
  })

  it('a double click goes one level deeper, toward the pointer', async () => {
    await reset()
    await click('h1')
    await pause()
    await doubleClick('h1')
    expect(selected).toBe('A')
    await pause()
    await doubleClick('h1')
    expect(selected).toBe('a1')
  })

  it('a click on a sibling of the selection takes the sibling, not what is under the pointer', async () => {
    await reset()
    await click('h1')
    await pause()
    await doubleClick('h1')
    await pause()
    await doubleClick('h1')
    expect(selected).toBe('a1')
    await pause()
    await click('h2')
    expect(selected).toBe('a2')
  })

  it('a click in another branch climbs only to the nearest ancestor that holds both', async () => {
    await reset()
    await click('h1')
    await pause()
    await doubleClick('h1')
    await pause()
    await doubleClick('h1')
    expect(selected).toBe('a1')
    await pause()
    await click('h3') // inside column B: the row holds A and B, so it lands on B
    expect(selected).toBe('B')
    await pause()
    await click('s1') // in the other section: back to the top level
    expect(selected).toBe('foot')
  })

  it('a click on the parent’s own gap or padding selects the parent', async () => {
    await reset()
    await click('h1')
    await pause()
    await doubleClick('h1')
    expect(selected).toBe('A')
    await pause()
    await click('row') // the row around the columns: the parent of the selection
    expect(selected).toBe('row')
  })

  it('Ctrl/⌘ + click takes the deepest element at once', async () => {
    await reset()
    await click('h1', { ctrlKey: true })
    expect(selected).toBe('h1')
    await pause()
    await click('h3', { metaKey: true })
    expect(selected).toBe('h3')
  })

  it('Enter selects the children as a group, Shift+Enter goes back to the parent', async () => {
    await reset()
    await click('h1')
    await pause()
    await doubleClick('h1')
    expect(selected).toBe('A')
    await key({ key: 'Enter' })
    expect(group).toEqual(['a1', 'a2'])
    await key({ key: 'Enter', shiftKey: true })
    expect(selected).toBe('A')
  })

  it('diving into a text selects it first; only another double click edits, and Esc leaves it selected', async () => {
    await reset()
    await click('h1')
    await pause()
    await doubleClick('h1')
    await pause()
    await doubleClick('h1')
    expect(selected).toBe('a1')
    await pause()
    await doubleClick('h1') // a1 -> its heading, which is a text: picked, not opened for typing
    expect(selected).toBe('h1')
    expect(document.querySelector('[contenteditable]')).toBeNull()
    await pause()
    await doubleClick('h1') // already selected: now it edits
    expect(selected).toBe('h1')
    expect(document.querySelector('[contenteditable]')).toBe(byId('h1'))
    await key({ key: 'Escape' })
    expect(document.querySelector('[contenteditable]')).toBeNull()
    expect(selected).toBe('h1')
  })

  it('a div with two texts: a double click picks the text under the pointer without editing it', async () => {
    await reset()
    await click('h1')
    await pause()
    await doubleClick('h1')
    await pause()
    await doubleClick('h1')
    expect(selected).toBe('a1')
    await pause()
    await doubleClick('p1')
    expect(selected).toBe('p1')
    expect(document.querySelector('[contenteditable]')).toBeNull()
  })
})
