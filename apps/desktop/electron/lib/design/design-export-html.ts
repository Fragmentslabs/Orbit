import path from 'node:path'
import { promises as fsp } from 'node:fs'
import { readDesignCanvas } from './design-canvas'
import { getDesign, resolveDesignFile } from './design-store'

/**
 * HTML export of a design canvas: every artboard becomes ONE self-contained file (its linked style
 * sheets, images and fonts travel inside it as `<style>` and `data:` URIs), so it opens anywhere —
 * alone, or in a folder next to the others.
 *
 * When several artboards are exported and they link to each other (`<a href="Other.html">`, the
 * prototype the Presentation mode plays), the file names are kept — so the links keep working —
 * and every file also gets a small navigation (←/→ and two buttons) following the canvas order.
 */

export interface ExportedHtml {
  file: string
  title: string
  html: string
}

/** What a reader gets for a relative reference: its bytes and type, or null when it is not readable. */
export type AssetReader = (relative: string) => Promise<{ data: Buffer; mime: string } | null>

const MAX_ASSET_BYTES = 10 * 1024 * 1024

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.css': 'text/css',
  '.js': 'text/javascript',
}

const REMOTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i

/** `ref` as a path inside the canvas folder, or null for what is not a local file (URL, anchor, data). */
export function localRef(ref: string, fromFile: string): string | null {
  const clean = ref.trim().split(/[?#]/)[0]
  if (!clean || REMOTE.test(ref.trim())) return null
  let decoded = clean
  try {
    decoded = decodeURIComponent(clean)
  } catch {
    return null
  }
  const joined = decoded.startsWith('/') ? decoded.replace(/^\/+/, '') : path.posix.join(path.posix.dirname(fromFile.replace(/\\/g, '/')), decoded)
  const normal = path.posix.normalize(joined)
  if (!normal || normal === '.' || normal.startsWith('..')) return null
  return normal
}

async function replaceAsync(source: string, pattern: RegExp, replacer: (match: RegExpMatchArray) => Promise<string>): Promise<string> {
  const matches = [...source.matchAll(pattern)]
  if (matches.length === 0) return source
  const parts = await Promise.all(matches.map(replacer))
  let out = ''
  let last = 0
  matches.forEach((match, i) => {
    const at = match.index ?? 0
    out += source.slice(last, at) + parts[i]
    last = at + match[0].length
  })
  return out + source.slice(last)
}

const dataUri = (asset: { data: Buffer; mime: string }) => `data:${asset.mime};base64,${asset.data.toString('base64')}`

/** Rewrites every `url(...)` of a piece of CSS to a data URI (paths are relative to `fromFile`). */
export async function inlineCssUrls(css: string, fromFile: string, read: AssetReader): Promise<string> {
  return replaceAsync(css, /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi, async (m) => {
    const ref = m[1] ?? m[2] ?? m[3] ?? ''
    const rel = localRef(ref, fromFile)
    const asset = rel ? await read(rel) : null
    return asset ? `url("${dataUri(asset)}")` : m[0]
  })
}

/** Makes one artboard's HTML self-contained: sheets, images, media, scripts and CSS urls come inside. */
export async function inlineLocalAssets(html: string, file: string, read: AssetReader): Promise<string> {
  // <link rel="stylesheet" href="x.css"> → <style>
  let out = await replaceAsync(html, /<link\b[^>]*>/gi, async (m) => {
    const tag = m[0]
    if (!/\brel\s*=\s*["']?[^"'>]*stylesheet/i.test(tag)) return tag
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
    const rel = href ? localRef(href[1] ?? href[2] ?? '', file) : null
    const asset = rel ? await read(rel) : null
    if (!asset || !rel) return tag
    const css = await inlineCssUrls(asset.data.toString('utf8'), rel, read)
    return `<style data-from="${rel.replace(/"/g, '')}">\n${css}\n</style>`
  })
  // <script src="x.js"></script> → inline script
  out = await replaceAsync(out, /<script\b([^>]*?)\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')([^>]*)>\s*<\/script>/gi, async (m) => {
    const rel = localRef(m[2] ?? m[3] ?? '', file)
    const asset = rel ? await read(rel) : null
    if (!asset) return m[0]
    const attrs = `${m[1]} ${m[4]}`.replace(/\s+/g, ' ').trim()
    return `<script${attrs ? ` ${attrs}` : ''}>\n${asset.data.toString('utf8').replace(/<\/script/gi, '<\\/script')}\n</script>`
  })
  // src / poster / srcset-less media references
  out = await replaceAsync(out, /(\s(?:src|poster|data)\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi, async (m) => {
    const rel = localRef(m[2] ?? m[3] ?? '', file)
    const asset = rel ? await read(rel) : null
    return asset ? `${m[1]}"${dataUri(asset)}"` : m[0]
  })
  // <style> blocks and style="" attributes with url(...)
  out = await replaceAsync(out, /<style\b[^>]*>([\s\S]*?)<\/style>/gi, async (m) => {
    if (!/url\(/i.test(m[1])) return m[0]
    const css = await inlineCssUrls(m[1], file, read)
    return m[0].replace(m[1], () => css)
  })
  out = await replaceAsync(out, /(\sstyle\s*=\s*)"([^"]*url\([^"]*)"/gi, async (m) => `${m[1]}"${(await inlineCssUrls(m[2], file, read)).replace(/"/g, '&quot;')}"`)
  return out
}

/** The exported files an HTML points to with `<a href>` (the links of a prototype). */
export function linkedFiles(html: string, file: string, files: string[]): string[] {
  const known = new Map(files.map((f) => [f.toLowerCase(), f]))
  const found: string[] = []
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const rel = localRef(m[1] ?? m[2] ?? '', file)
    const hit = rel ? known.get(rel.toLowerCase()) : undefined
    if (hit && hit !== file && !found.includes(hit)) found.push(hit)
  }
  return found
}

const hrefOf = (file: string) => file.split('/').map(encodeURIComponent).join('/')

/** Adds ←/→ navigation (and two discreet buttons) between the exported screens. */
export function injectNavigation(html: string, prev: string | null, next: string | null): string {
  if (!prev && !next) return html
  const config = JSON.stringify({ prev: prev ? hrefOf(prev) : null, next: next ? hrefOf(next) : null })
  const snippet = `
<script data-orbit-nav>
(() => {
  const nav = ${config};
  const go = (to) => { if (to) location.href = to };
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') go(nav.next);
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(nav.prev);
  });
  const bar = document.createElement('div');
  bar.setAttribute('data-orbit-nav-bar', '');
  bar.style.cssText = 'position:fixed;left:50%;bottom:12px;transform:translateX(-50%);display:flex;gap:6px;z-index:2147483647;opacity:.25;transition:opacity .15s;font:13px system-ui,sans-serif';
  bar.onmouseenter = () => { bar.style.opacity = '1' };
  bar.onmouseleave = () => { bar.style.opacity = '.25' };
  const button = (label, to) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.disabled = !to;
    b.style.cssText = 'width:32px;height:32px;border-radius:16px;border:1px solid rgba(0,0,0,.2);background:rgba(255,255,255,.92);color:#111;cursor:' + (to ? 'pointer' : 'default') + ';opacity:' + (to ? 1 : .4);
    b.onclick = () => go(to);
    return b;
  };
  bar.append(button('\\u2190', nav.prev), button('\\u2192', nav.next));
  document.body.appendChild(bar);
})();
</script>`
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${snippet}\n</body>`) : html + snippet
}

/**
 * Builds the HTML of the artboards (`only` = those files; otherwise every screen — a loose piece is
 * only exported when asked for by name), in canvas order. `null` when nothing could be read.
 */
export async function renderDesignHtml(id: string, only?: string[]): Promise<ExportedHtml[] | null> {
  const entry = await getDesign(id)
  if (!entry) return null
  let canvas
  try {
    canvas = await readDesignCanvas(entry.folder)
  } catch {
    return null
  }
  const read: AssetReader = async (relative) => {
    const target = resolveDesignFile(entry.folder, relative)
    if (!target) return null
    try {
      const stat = await fsp.stat(target)
      if (!stat.isFile() || stat.size > MAX_ASSET_BYTES) return null
      return { data: await fsp.readFile(target), mime: MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream' }
    } catch {
      return null
    }
  }
  const files = canvas.order.filter((file) => {
    const board = canvas.boards[file]
    if (!board || (only && !only.includes(file))) return false
    return only ? true : !board.free
  })
  const sources = new Map<string, string>()
  for (const file of files) {
    try {
      const target = resolveDesignFile(entry.folder, file)
      if (target) sources.set(file, await fsp.readFile(target, 'utf8'))
    } catch {
      /* a board that cannot be read does not cancel the others */
    }
  }
  const readable = files.filter((f) => sources.has(f))
  // A presentation = the exported screens link to each other.
  const presentation = readable.length > 1 && readable.some((f) => linkedFiles(sources.get(f) ?? '', f, readable).length > 0)
  const out: ExportedHtml[] = []
  for (const [index, file] of readable.entries()) {
    let html = await inlineLocalAssets(sources.get(file) ?? '', file, read)
    if (presentation) html = injectNavigation(html, readable[index - 1] ?? null, readable[index + 1] ?? null)
    out.push({ file, title: canvas.boards[file]?.title?.trim() || file.replace(/\.html?$/i, ''), html })
  }
  return out.length > 0 ? out : null
}
