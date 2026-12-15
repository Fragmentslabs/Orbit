import { tool, type ToolSet } from 'ai'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { AUDIO_SCHEME, audioExt, audioIdFrom, resolveAudioFile, saveAudio } from '../audio-store'
import { getMediaEntry } from '../media'
import { resolveSafePath, type ToolContext } from './context'

/**
 * `show_audio` — includes an audio IN THE RESPONSE, visible to the user in the chat
 * (the same player as audio_generate/attachments). Mirror of `show_image`:
 *
 * - `path`: an audio file of the working folder — copied into the app's audio
 *   collection (saveAudio → orbit-audio://) so the player serves it with Range;
 * - `audio`: an audio already in the app (the aud_… ref / orbit-audio:// URL that
 *   audio_generate, speak, sfx_generate, media_compress or ytdlp_download returned).
 *
 * The chat-engine turns the returned `{ audioUrl, title }` into an audio part at
 * the point of the answer where the tool was called — including when it is called
 * nested inside run_tools.
 */
export function createShowAudioTool(ctx: ToolContext | null): ToolSet {
  return {
    show_audio: tool({
      description:
        'Includes an AUDIO IN YOUR RESPONSE, visible to the user in the chat (the app\'s player). ' +
        'path: an audio file in the working folder (wav/mp3/m4a/aac/ogg/opus/webm/flac) — it is kept in the app\'s audio collection; ' +
        'audio: an audio already in the app, with its aud_… ref or orbit-audio:// URL (from audio_generate, speak, transcribe…). ' +
        'The player appears at the point in the response where the tool was called — don\'t describe it at length afterward.',
      inputSchema: z.object({
        path: z
          .string()
          .optional()
          .describe('Relative path to an audio file in the working folder (wav/mp3/m4a/aac/ogg/opus/webm/flac)'),
        audio: z
          .string()
          .optional()
          .describe('Audio already in the app: aud_… ref or orbit-audio:// URL'),
        title: z.string().optional().describe('Title shown on the player'),
      }),
      execute: async ({ path: audioPath, audio, title }) => {
        if (audio) {
          const id = audioIdFrom(audio)
          const file = id ? resolveAudioFile(id) : null
          if (!id || !file) return `Invalid audio reference: ${audio}`
          try {
            await fsp.access(file)
          } catch {
            return `Audio not found in the app: ${audio}`
          }
          const entry = await getMediaEntry(id)
          return {
            audioUrl: `${AUDIO_SCHEME}://${id}`,
            title: title || entry?.name || id,
            message: 'Audio attached to the reply — the user already sees the player in the chat.',
          }
        }
        if (!audioPath) return 'Provide audio or path.'
        if (!ctx) {
          return 'There is no working folder in this conversation — provide audio (an aud_… reference or orbit-audio:// URL already in the app).'
        }
        const resolved = resolveSafePath(ctx, audioPath)
        const ext = audioExt('', resolved)
        if (!ext) {
          return `Unsupported audio format (${path.extname(resolved) || 'no extension'}) — use wav/mp3/m4a/aac/ogg/opus/webm/flac.`
        }
        let buffer: Buffer
        try {
          buffer = await fsp.readFile(resolved)
        } catch {
          return `Audio file not found: ${audioPath}`
        }
        const name = title || path.basename(resolved)
        const saved = await saveAudio(buffer, ext, { sessionId: ctx.sessionId, name, source: 'chat' })
        return {
          audioUrl: saved.url,
          title: name,
          message: 'Audio attached to the reply — the user already sees the player in the chat.',
        }
      },
    }),
  }
}
