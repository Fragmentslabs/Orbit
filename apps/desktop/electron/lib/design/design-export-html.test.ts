import { describe, expect, it } from 'vitest'
import { injectNavigation, inlineLocalAssets, linkedFiles, localRef, type AssetReader } from './design-export-html'

const files: Record<string, string> = {
  'base.css': 'body{background:url(img/bg.png)}',
  'img/bg.png': 'PNG',
  'img/logo.svg': '<svg/>',
}
const read: AssetReader = async (rel) => (rel in files ? { data: Buffer.from(files[rel]), mime: rel.endsWith('.css') ? 'text/css' : 'image/png' } : null)

describe('localRef', () => {
  it('resolves relative to the file and refuses what leaves the folder or is remote', () => {
    expect(localRef('img/a.png', 'Home.html')).toBe('img/a.png')
    expect(localRef('../a.png', 'screens/Home.html')).toBe('a.png')
    expect(localRef('../../a.png', 'Home.html')).toBeNull()
    expect(localRef('https://x.dev/a.png', 'Home.html')).toBeNull()
    expect(localRef('data:image/png;base64,AAA', 'Home.html')).toBeNull()
    expect(localRef('#top', 'Home.html')).toBeNull()
  })
})

describe('inlineLocalAssets', () => {
  it('inlines the sheet (and the urls inside it) and the images', async () => {
    const html = '<link rel="stylesheet" href="base.css"><img src="img/logo.svg"><img src="https://x.dev/y.png">'
    const out = await inlineLocalAssets(html, 'Home.html', read)
    expect(out).toContain('<style')
    expect(out).toContain('url("data:image/png;base64,')
    expect(out).not.toContain('href="base.css"')
    expect(out).toContain('src="data:image/png;base64,')
    expect(out).toContain('https://x.dev/y.png')
  })

  it('leaves what it cannot read alone', async () => {
    const html = '<img src="missing.png">'
    expect(await inlineLocalAssets(html, 'Home.html', read)).toBe(html)
  })
})

describe('presentation', () => {
  it('finds the links between exported screens', () => {
    const html = '<a href="Next.html">go</a><a href="https://x.dev">out</a><a href="Other.html">no</a>'
    expect(linkedFiles(html, 'Home.html', ['Home.html', 'Next.html'])).toEqual(['Next.html'])
  })

  it('injects navigation before </body>, with the neighbours', () => {
    const out = injectNavigation('<body>x</body>', 'A.html', 'C.html')
    expect(out).toContain('data-orbit-nav')
    expect(out).toContain('"prev":"A.html"')
    expect(out.indexOf('data-orbit-nav')).toBeLessThan(out.indexOf('</body>'))
  })

  it('does nothing for a single screen', () => {
    expect(injectNavigation('<body></body>', null, null)).toBe('<body></body>')
  })
})
