import { app } from 'electron'
import { tool, type ToolSet } from 'ai'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { buildContactSheet } from '../image-search/sheet'
import { probeMedia, runFfmpeg } from '../video/ffmpeg'
import { addVideoToGallery } from '../video/video-gallery'
import { recallVideoResult, rememberVideoResults } from '../video-search/cache'
import { downloadVideoFile, resolveFile } from '../video-search/download'
import { MAX_VIDEO_RESULTS, searchVideos } from '../video-search/search'
import type { VideoProvider, VideoResult } from '../video-search/types'

/**
 * Searching and importing video clips from open sources (the Internet Archive and Wikimedia
 * Commons) — the video counterpart of image_search / image_import.
 *
 * The agent SEARCHES, looks at a sheet with one frame per candidate and imports the clips it
 * chose; each one enters the app as a video (`orbit-video://vid_…`) carrying author and license,
 * and can be cut to the part that is wanted. From then on it is any footage: video_probe,
 * video_timeline, an EDL source. The credit line is part of what comes back, because the license
 * usually requires it to appear in the finished video.
 */

const sheetStash = new Map<string, string>()
const MAX_IMPORT = 4
const SAFE_SESSION = /^[A-Za-z0-9_-]+$/

const LABEL: Record<VideoProvider, string> = { archive: 'Internet Archive', commons: 'Wikimedia Commons' }

function clock(seconds: number): string {
  const s = Math.round(seconds)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function describe(result: VideoResult, n: number): string {
  const bits = [
    result.credit.license,
    result.width && result.height ? `${result.width}x${result.height}` : null,
    result.durationSec !== undefined ? clock(result.durationSec) : null,
    result.sizeBytes ? `${(result.sizeBytes / 1e6).toFixed(0)} MB` : null,
    result.year ?? null,
  ].filter(Boolean)
  const by = result.credit.creator ? `, by ${result.credit.creator}` : ''
  const note = result.description ? `\n   ${result.description}` : ''
  return `${n}. ${result.id} — "${result.title}"${by} · ${bits.join(' · ')} · ${LABEL[result.provider]}${note}`
}

function clipsDir(sessionId: string): string {
  if (!SAFE_SESSION.test(sessionId)) throw new Error(`invalid session id: ${sessionId}`)
  return path.join(app.getPath('userData'), 'orbit-data', 'video-search', sessionId)
}

function fileName(result: VideoResult, ext: string): string {
  const slug = result.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'clip'
  return `${slug}-${Date.now().toString(36)}.${ext}`
}

/** Cuts [start, end] (seconds) out of `file` into a new mp4 and removes the original. */
async function trim(file: string, start: number, end: number | undefined): Promise<string> {
  const out = file.replace(/\.[a-z0-9]+$/i, '') + '-cut.mp4'
  const args = ['-ss', String(start), '-i', file]
  if (end !== undefined) args.push('-t', String(Math.max(0.5, end - start)))
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', out)
  await runFfmpeg(args)
  await fs.rm(file, { force: true })
  return out
}

export function createVideoSearchTools(scope: { sessionId: string; modelVision: boolean }): ToolSet {
  return {
    video_search: tool({
      description:
        'Searches openly licensed video clips on the Internet Archive (public-domain archive footage: newsreels, wartime and educational films, vintage ads) and Wikimedia Commons (short modern clips, some 4K), no key needed. Returns candidates with license, author, length and size, plus — when you can see images — a numbered sheet with one frame per clip so you CHOOSE by looking, not by the title. ' +
        'Use it when a video or documentary needs footage you do not have: b-roll, historical material, animals, places, aircraft, events. Search in English, and try a second, different query before settling for a poor match. The Internet Archive holds mostly old footage; for modern HD footage of a subject, Commons is the better bet. ' +
        'license: "commercial" (default — safe for a published video; allows CC BY and CC BY-SA, which still ask for the credit), "public-domain" (no credit needed) or "any". ' +
        'Results are not files yet: call video_import with the ids you chose, optionally with the part (start/end seconds) you want, since Archive films can be an hour long.',
      inputSchema: z.object({
        query: z.string().min(2).describe('What to look for, e.g. "bombing raid newsreel 1944" or "cat drinking water"'),
        count: z.number().int().min(1).max(MAX_VIDEO_RESULTS).optional().describe('How many candidates (default 8)'),
        license: z.enum(['commercial', 'public-domain', 'any']).optional(),
        orientation: z.enum(['landscape', 'portrait', 'square']).optional().describe('landscape for 16:9 video, portrait for 9:16 (only applied where the source says the size)'),
        provider: z.enum(['all', 'archive', 'commons']).optional(),
        minWidth: z.number().int().min(200).max(4000).optional().describe('Minimum width in px for Commons clips (default 640)'),
        maxDurationSec: z.number().int().min(1).max(36000).optional().describe('Drop clips longer than this when their length is known'),
      }),
      execute: async ({ query, count = 8, license = 'commercial', orientation, provider = 'all', minWidth = 640, maxDurationSec }, { toolCallId }) => {
        const providers: VideoProvider[] = provider === 'all' ? ['archive', 'commons'] : [provider]
        const { results, warnings } = await searchVideos({ query, limit: count, license, providers, orientation, minWidth, maxDurationSec })
        rememberVideoResults(results)
        if (results.length === 0) {
          return [
            `No video clips found for "${query}" with license=${license}.`,
            ...warnings.map((w) => `Warning: ${w}`),
            'Try other words (English, more specific or more general, or the era for archive footage), license "any" if a credit line is acceptable, or the other provider.',
          ].join('\n')
        }
        if (scope.modelVision) {
          const sheet = await buildContactSheet(results)
          if (sheet) sheetStash.set(toolCallId, sheet.toString('base64'))
        }
        return [
          `${results.length} clip(s) for "${query}" (license: ${license}):`,
          ...results.map((r, i) => describe(r, i + 1)),
          ...warnings.map((w) => `Warning: ${w}`),
          scope.modelVision
            ? 'The sheet shows one frame of each, in this order. Pick the ones that show what you need, then call video_import with their ids (and start/end for the part you want).'
            : 'You cannot see the frames: choose from the titles and say so to the user if the match is uncertain. Then call video_import with the ids.',
        ].join('\n')
      },
      toModelOutput: ({ toolCallId, output }) => {
        const sheet = sheetStash.get(toolCallId)
        sheetStash.delete(toolCallId)
        if (!sheet) return { type: 'text', value: String(output) }
        return {
          type: 'content',
          value: [
            { type: 'text', text: String(output) },
            { type: 'image-data', data: sheet, mediaType: 'image/webp' },
          ],
        }
      },
    }),

    video_import: tool({
      description:
        'Downloads clips found by video_search into the app, optionally cutting the part you want, so they can be used as footage: each one becomes a video in the Media tab with a player URL (orbit-video://vid_…) and a file path that video_probe, video_timeline and the edit list (EDL) understand, and keeps its author and license. ' +
        'Import only what you will use — files are large (up to 400 MB; an Archive film is often 100 MB or more, so give start/end to keep just the scene). It downloads one clip at a time and can take a while. ' +
        'The result gives the CREDIT LINE of each clip — the license usually requires it to be shown in the finished video, so put it in a credits card or caption and mention it to the user.',
      inputSchema: z.object({
        clips: z
          .array(
            z.object({
              id: z.string().describe('Id from video_search (ia:… / wc:…)'),
              start: z.number().min(0).optional().describe('Cut: start in seconds of the original'),
              end: z.number().min(0.5).optional().describe('Cut: end in seconds of the original'),
            }),
          )
          .min(1)
          .max(MAX_IMPORT),
      }),
      execute: async ({ clips }) => {
        const lines: string[] = []
        let imported = 0
        for (const clip of clips) {
          const result = recallVideoResult(clip.id)
          if (!result) {
            lines.push(`${clip.id}: not in the last search results (they expire) — run video_search again.`)
            continue
          }
          try {
            const file = await resolveFile(result)
            const dest = path.join(clipsDir(scope.sessionId), fileName(result, file.ext))
            await downloadVideoFile(file, dest)
            let final = dest
            const wantsCut = clip.start !== undefined || clip.end !== undefined
            if (wantsCut) final = await trim(dest, clip.start ?? 0, clip.end)
            const probe = await probeMedia(final).catch(() => null)
            if (!probe || probe.video.length === 0) {
              await fs.rm(final, { force: true })
              throw new Error('the file is not a readable video')
            }
            const { entry } = await addVideoToGallery({ file: final, name: result.title, sessionId: scope.sessionId, source: 'chat', probe, credit: result.credit })
            imported += 1
            const first = probe.video[0]
            lines.push(
              `${clip.id} → ${entry.videoUrl ?? final}\n` +
                `  file: ${final}\n` +
                `  ${first.width}x${first.height} · ${clock(probe.durationMs / 1000)}${wantsCut ? ` (cut from ${clock(clip.start ?? 0)})` : ''} · ${result.credit.license}\n` +
                `  Credit: ${result.credit.attribution}`,
            )
          } catch (err) {
            lines.push(`${clip.id}: could not be imported — ${err instanceof Error ? err.message : String(err)}`)
          }
        }
        lines.push(
          imported > 0
            ? 'Use the orbit-video:// URL or the file path as a source in video_probe / video_timeline / video_render, or as a <video> in a motion piece, and keep the credit lines: show them in the finished video. show_video({ path }) plays one in your reply.'
            : 'Nothing was imported.',
        )
        return lines.join('\n')
      },
    }),
  }
}
