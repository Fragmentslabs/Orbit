import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { archiveLicenseName, chooseArchiveFile, parseArchive, parseCommonsVideos } from './providers'
import { clearVideoResultCache, recallVideoResult, rememberVideoResults } from './cache'
import { downloadVideoFile, resolveFile } from './download'
import { acceptable, archiveTerms, archiveUrl, commonsVideoUrl, searchVideos } from './search'
import type { VideoSearchOptions } from './types'

const opts: VideoSearchOptions = { query: 'cat drinking', limit: 4, license: 'commercial', providers: ['archive', 'commons'], minWidth: 640 }

const archiveJson = {
  response: {
    docs: [
      { identifier: 'PrivateL1947', title: 'Private Life of a Cat', licenseurl: 'http://creativecommons.org/licenses/publicdomain/', year: 1947, creator: ['Alexander Hammid'] },
      { identifier: 'nolicense', title: 'No license stated' },
      { identifier: 'tsunami', title: 'Tsunami', licenseurl: 'http://creativecommons.org/licenses/by-nc-nd/2.0/' },
    ],
  },
}

const commonsJson = {
  query: {
    pages: {
      '2': { pageid: 2, index: 2, title: 'File:Plane landing.webm', imageinfo: [{ width: 3840, height: 2160, size: 45_000_000, duration: 20, mime: 'video/webm', mediatype: 'VIDEO', url: 'https://upload.wikimedia.org/a/Plane_landing.webm?utm_source=x', thumburl: 'https://thumb.wikimedia.org/p.jpg?utm_source=x', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Plane_landing.webm', extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, Artist: { value: '<a href="x">Jane</a>' } } }] },
      '1': { pageid: 1, index: 1, title: 'File:Cat drinks.webm', imageinfo: [{ width: 1280, height: 720, size: 10_000_000, duration: 23.6, mime: 'video/webm', mediatype: 'VIDEO', url: 'https://upload.wikimedia.org/a/Cat_drinks.webm', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Cat_drinks.webm', extmetadata: { LicenseShortName: { value: 'Public domain' } } }] },
      '3': { pageid: 3, index: 3, title: 'File:Photo.jpg', imageinfo: [{ mime: 'image/jpeg', mediatype: 'BITMAP', url: 'https://x/p.jpg', descriptionurl: 'https://x', extmetadata: { LicenseShortName: { value: 'CC0' } } }] },
    },
  },
}

describe('Internet Archive parsing', () => {
  it('names the license from its url', () => {
    expect(archiveLicenseName('http://creativecommons.org/licenses/publicdomain/')).toBe('Public domain')
    expect(archiveLicenseName('http://creativecommons.org/licenses/by-sa/4.0/')).toBe('CC BY-SA 4.0')
    expect(archiveLicenseName('https://creativecommons.org/publicdomain/zero/1.0/')).toBe('CC0 1.0')
    expect(archiveLicenseName(undefined)).toBe('')
  })

  it('keeps only items that state a license, with a ready credit line', () => {
    const results = parseArchive(archiveJson)
    expect(results.map((r) => r.id)).toEqual(['ia:PrivateL1947', 'ia:tsunami'])
    expect(results[0].credit.attribution).toContain('Private Life of a Cat')
    expect(results[0].credit.attribution).toContain('Source: https://archive.org/details/PrivateL1947')
  })

  it('picks the biggest file that fits the limit, else the smallest', () => {
    const files = { files: [
      { name: 'a.mp4', format: 'h.264', size: '137000000' },
      { name: 'a_512kb.mp4', format: '512Kb MPEG4', size: '92000000' },
      { name: 'a_256kb.mp4', format: 'h.264', size: '16000000' },
      { name: 'a.jpg', format: 'JPEG', size: '9000' },
      { name: 'a_thumb.mp4', format: 'h.264', size: '100' },
    ] }
    expect(chooseArchiveFile('a', files, 100_000_000)?.name).toBe('a_512kb.mp4')
    expect(chooseArchiveFile('a', files, 1_000_000_000)?.name).toBe('a.mp4')
    expect(chooseArchiveFile('a', files, 1000)?.name).toBe('a_256kb.mp4')
    expect(chooseArchiveFile('a', { files: [] }, 1e9)).toBeNull()
  })
})

describe('Commons parsing', () => {
  it('keeps videos only, in relevance order, with clean addresses', () => {
    const results = parseCommonsVideos(commonsJson)
    expect(results.map((r) => r.id)).toEqual(['wc:1', 'wc:2'])
    expect(results[1].downloadUrl).toBe('https://upload.wikimedia.org/a/Plane_landing.webm')
    expect(results[1].thumbUrl).toBe('https://thumb.wikimedia.org/p.jpg')
    expect(results[1].credit.creator).toBe('Jane')
    expect(results[1].durationSec).toBe(20)
  })
})

describe('search', () => {
  it('builds safe Archive queries', () => {
    expect(archiveTerms('cat "drinking" (water) OR dog')).toEqual(['cat', 'drinking', 'water', 'dog'])
    const url = decodeURIComponent(archiveUrl(opts).replace(/\+/g, " "))
    expect(url).toContain('mediatype:movies')
    expect(url).toContain('title:(cat AND drinking)')
    expect(decodeURIComponent(archiveUrl({ ...opts, license: "public-domain" }).replace(/\+/g, " "))).toContain('licenseurl:*publicdomain*')
    expect(decodeURIComponent(commonsVideoUrl(opts).replace(/\+/g, " "))).toContain('cat drinking filetype:video')
  })

  it('filters by license, size and orientation', () => {
    const [pd, nc] = parseArchive(archiveJson)
    expect(acceptable(pd, opts)).toBe(true)
    expect(acceptable(nc, opts)).toBe(false)
    const [cat, plane] = parseCommonsVideos(commonsJson)
    expect(acceptable(cat, { ...opts, orientation: 'portrait' })).toBe(false)
    expect(acceptable(plane, { ...opts, license: 'public-domain' })).toBe(false)
    expect(acceptable({ ...cat, sizeBytes: 900_000_000 }, opts)).toBe(false)
    expect(acceptable({ ...cat, durationSec: 600 }, { ...opts, maxDurationSec: 60 })).toBe(false)
  })

  it('joins both providers and survives one failing', async () => {
    const fetcher = async (url: string) => {
      if (url.startsWith('https://archive.org/')) return new Response(JSON.stringify(archiveJson), { status: 200 })
      return new Response('slow down', { status: 429 })
    }
    const outcome = await searchVideos(opts, fetcher as never, 10)
    expect(outcome.results.map((r) => r.id)).toEqual(['ia:PrivateL1947'])
    expect(outcome.warnings.join(' ')).toMatch(/Wikimedia Commons: rate limit/)
  })
})

describe('result cache', () => {
  it('remembers by id and forgets after the time to live', () => {
    clearVideoResultCache()
    const [r] = parseArchive(archiveJson)
    rememberVideoResults([r], 1000)
    expect(recallVideoResult('ia:PrivateL1947', 2000)?.title).toBe('Private Life of a Cat')
    expect(recallVideoResult('ia:PrivateL1947', 1000 + 3 * 60 * 60 * 1000)).toBeNull()
  })
})

describe('download', () => {
  const dirs: string[] = []
  afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })))
  const tmp = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vsearch-'))
    dirs.push(d)
    return d
  }
  const video = (body: string, type = 'video/mp4', status = 200) => async () => new Response(body, { status, headers: { 'content-type': type } })

  it('resolves a Commons file from the result and an Archive one from the item listing', async () => {
    const [cat] = parseCommonsVideos(commonsJson)
    expect(await resolveFile(cat)).toMatchObject({ url: 'https://upload.wikimedia.org/a/Cat_drinks.webm', ext: 'webm' })
    const [ia] = parseArchive(archiveJson)
    const listing = async () => new Response(JSON.stringify({ files: [{ name: 'PrivateL1947_512kb.mp4', format: '512Kb MPEG4', size: '92000000' }] }), { status: 200 })
    expect(await resolveFile(ia, listing as never)).toMatchObject({ ext: 'mp4', url: 'https://archive.org/download/PrivateL1947/PrivateL1947_512kb.mp4' })
  })

  it('writes the file to disk', async () => {
    const dest = path.join(tmp(), 'a.mp4')
    const bytes = await downloadVideoFile({ url: 'https://archive.org/a.mp4', ext: 'mp4' }, dest, video('0123456789') as never)
    expect(bytes).toBe(10)
    expect(fs.readFileSync(dest, 'utf8')).toBe('0123456789')
  })

  it('refuses what is not a safe video', async () => {
    const dest = path.join(tmp(), 'a.mp4')
    await expect(downloadVideoFile({ url: 'http://archive.org/a.mp4', ext: 'mp4' }, dest, video('x') as never)).rejects.toThrow(/unsafe/)
    await expect(downloadVideoFile({ url: 'https://127.0.0.1/a.mp4', ext: 'mp4' }, dest, video('x') as never)).rejects.toThrow(/unsafe/)
    await expect(downloadVideoFile({ url: 'https://archive.org/a.exe', ext: 'exe' }, dest, video('x') as never)).rejects.toThrow(/unsupported/)
    await expect(downloadVideoFile({ url: 'https://archive.org/a.mp4', ext: 'mp4' }, dest, video('<html>', 'text/html') as never)).rejects.toThrow(/not a video/)
    await expect(downloadVideoFile({ url: 'https://archive.org/a.mp4', ext: 'mp4', sizeBytes: 500 }, dest, video('x') as never, 100)).rejects.toThrow(/limit/)
  })

  it('stops a body that outgrows the limit and leaves no partial file', async () => {
    const dest = path.join(tmp(), 'a.mp4')
    await expect(downloadVideoFile({ url: 'https://archive.org/a.mp4', ext: 'mp4' }, dest, video('x'.repeat(500)) as never, 100)).rejects.toThrow()
    expect(fs.existsSync(dest)).toBe(false)
  })
})
