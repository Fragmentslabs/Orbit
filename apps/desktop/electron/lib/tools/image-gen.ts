import { tool } from 'ai'
import sharp from 'sharp'
import { z } from 'zod'
import type { ImageAspect, ImageModelInfo, ImageRecord } from '@shared/image-gen'
import { getImageEngine } from '../image-gen'
import { pickGenerator } from '../image-gen/application/pick-generator'
import { sizeForAspect } from '../image-gen/domain/generation'
import { getMediaEntry, mediaIdFromUrl, readMedia, saveMedia } from '../media'
import type { ImageToolHooks } from './image'

/**
 * Making and redrawing pictures with the models the person downloaded for the Images tab.
 *
 * These tools exist only while a generator is installed (see `hasInstalledImageGenerator`): a
 * chat that offered to draw without a model would only fail. Everything runs on this machine, so
 * nothing leaves it and nothing is charged. `image_edit` stays the tool for pixel work (resize,
 * crop, background); these two INVENT pixels, which is why the descriptions keep them apart.
 *
 * Every picture lands in two places: the chat's gallery (so it shows in the reply and can be
 * shown again) and the Images tab's library (where the person can edit, enlarge or reuse it).
 */

const ASPECTS = ['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16'] as const

const MAX_COUNT = 4

/** A picture of the chat's gallery as PNG bytes, or the reason it cannot be used. */
async function loadAsPng(ref: string): Promise<{ png: Buffer; name: string } | string> {
  const id = mediaIdFromUrl(ref)
  if (!id) return `Not a gallery image: ${ref}. Pass the orbit-media:// URL of an image in this chat.`
  const entry = await getMediaEntry(id)
  const file = entry ? await readMedia(id) : null
  if (!entry || !file) return `Image not found in the gallery: ${ref}`
  try {
    return { png: await sharp(file.buffer).png().toBuffer(), name: entry.name || id }
  } catch (err) {
    return `Could not read ${ref} as a picture: ${(err as Error).message}`
  }
}

async function reasonNoModel(models: ImageModelInfo[], needsPictures: boolean): Promise<string> {
  const installed = models.some((m) => m.spec.kind === 'generator' && m.state === 'installed')
  return installed && needsPictures
    ? 'None of the installed image models can take pictures as input. Tell the user to download one that edits (for example FLUX.2 Klein) in the Images tab.'
    : 'No image model is installed. Tell the user to download one in the Images tab.'
}

export function createImageGenTools(scope: { sessionId: string }, hooks?: ImageToolHooks) {
  const engine = () => getImageEngine().service

  /** Stores each picture in the chat's gallery and builds what the chat shows. */
  const publish = async (records: ImageRecord[], alt: string, parent: string | null) => {
    const service = engine()
    const images: Array<{ mediaUrl: string; alt: string }> = []
    for (const record of records) {
      const png = Buffer.from(await service.image(record.id))
      const mediaUrl = await saveMedia(png, 'png', {
        source: 'chat',
        sessionId: scope.sessionId,
        name: alt.slice(0, 80),
        parentId: parent ? (mediaIdFromUrl(parent) ?? undefined) : undefined,
      })
      // A generated picture is a deliverable, not a rung of a ladder: it must survive the turn.
      hooks?.noteDerived(mediaUrl, parent, true)
      images.push({ mediaUrl, alt })
    }
    return images
  }

  /** The records of the Images tab that stand in for the gallery pictures the person gave. */
  const importAll = async (refs: string[]): Promise<{ ids: string[] } | string> => {
    const ids: string[] = []
    for (const ref of refs) {
      const loaded = await loadAsPng(ref)
      if (typeof loaded === 'string') return loaded
      const record = await engine().importImage({ png: loaded.png.toString('base64'), name: loaded.name })
      ids.push(record.id)
    }
    return { ids }
  }

  const run = async (
    model: ImageModelInfo,
    count: number,
    make: (index: number) => Parameters<ReturnType<typeof engine>['generateAndWait']>[0],
    signal?: AbortSignal,
  ): Promise<ImageRecord[] | string> => {
    const records: ImageRecord[] = []
    try {
      for (let i = 0; i < count; i++) records.push(await engine().generateAndWait(make(i), signal))
    } catch (err) {
      if (signal?.aborted) throw err
      const done = records.length > 0 ? ` (${records.length} of ${count} were made)` : ''
      return `Could not draw with ${model.spec.name}: ${(err as Error).message}${done}`
    }
    return records
  }

  return {
    image_generate: tool({
      description:
        'Draws a NEW picture from a description, with an AI image model running on this computer (free, private, no data leaves). Use it when the user asks to create, draw, illustrate or generate an image. For resizing, cropping, compressing or removing a background of an EXISTING image use image_edit; to change what is IN an existing picture use image_redraw.\n' +
        'Write the prompt in English, concrete and visual: subject first, then setting, light, composition and medium; no vague praise. Keep everything the user asked for and do not add unrelated subjects. It takes from several seconds to over a minute per picture, so make one unless the user asked for options; when they do, pass count (up to 4) — each comes out different. The pictures appear in your reply on their own and are also kept in the Images tab.\n' +
        'With references (orbit-media:// URLs), the model uses them as visual references — a character, a place, a style. Say in the prompt what each is for, naming them "image 1", "image 2" in the order given.',
      inputSchema: z.object({
        prompt: z.string().min(3).describe('What to draw, in English'),
        aspect: z.enum(ASPECTS).optional().describe('Proportion; 1:1 by default. 16:9 and 3:2 for landscapes, 9:16 and 2:3 for portraits and phone wallpapers'),
        count: z.number().int().min(1).max(MAX_COUNT).optional().describe('How many different pictures; 1 by default'),
        references: z.array(z.string()).max(4).optional().describe('orbit-media:// URLs of pictures to use as references'),
        alt: z.string().optional().describe('Short caption shown under the picture, in the language of the conversation'),
      }),
      execute: async ({ prompt, aspect, count, references, alt }, options) => {
        const service = engine()
        const models = await service.models()
        const refs = references ?? []
        const model = pickGenerator(models, (await service.history()).map((r) => r.modelId), { references: refs.length })
        if (!model) return reasonNoModel(models, refs.length > 0)
        const traits = model.spec.generator!
        const size = sizeForAspect((aspect ?? '1:1') as ImageAspect, traits.nativeSize, traits.sizeMultiple)

        let imported: string[] = []
        if (refs.length > 0) {
          const result = await importAll(refs)
          if (typeof result === 'string') return result
          imported = result.ids
        }
        const records = await run(
          model,
          count ?? 1,
          () => ({
            modelId: model.spec.id,
            prompt,
            ...size,
            ...(imported.length > 0 ? { edit: { imageId: imported[0], referenceIds: imported.slice(1) } } : {}),
          }),
          options?.abortSignal,
        )
        if (typeof records === 'string') return records
        const images = await publish(records, alt ?? prompt, null)
        const seconds = Math.round(records.reduce((sum, r) => sum + r.durationMs, 0) / 1000)
        return {
          images,
          message: `${images.length} picture${images.length === 1 ? '' : 's'} made with ${model.spec.name} in ${seconds}s (${records[0].width}x${records[0].height}). They are in the reply and in the Images tab.`,
        }
      },
    }),

    image_redraw: tool({
      description:
        'Changes what is IN an existing picture by redrawing it with an AI image model on this computer: add, remove or swap an object, change a colour, change the style or the scene, put the person in another place. The rest of the picture is kept as much as the model manages. Use it when the user asks to edit a picture by describing a change. For resizing, cropping, compressing, adjusting tone or removing a flat background use image_edit instead: that does not invent pixels.\n' +
        'The instruction is one or two short imperative sentences in English that describe ONLY the change ("Make the scarf red.", "Remove the person on the left.", "Add a small wooden boat on the lake."), naming the thing precisely and saying where it is. The result is a NEW picture; the original is not touched. It takes up to a minute or two. Extra pictures in references are used as visual references ("image 2", in the order given; the picture to edit is image 1).',
      inputSchema: z.object({
        ref: z.string().describe('orbit-media:// URL of the picture to change'),
        instruction: z.string().min(3).describe('The change, in English'),
        references: z.array(z.string()).max(3).optional().describe('orbit-media:// URLs of pictures that show what to add or imitate'),
        alt: z.string().optional().describe('Short caption shown under the result, in the language of the conversation'),
      }),
      execute: async ({ ref, instruction, references, alt }, options) => {
        const service = engine()
        const models = await service.models()
        const all = [ref, ...(references ?? [])]
        const model = pickGenerator(models, (await service.history()).map((r) => r.modelId), { references: all.length })
        if (!model) return reasonNoModel(models, true)
        const traits = model.spec.generator!
        if (all.length > traits.edit!.references) {
          return `${model.spec.name} takes up to ${traits.edit!.references} picture(s) as input and ${all.length} were given. Use fewer references.`
        }
        const imported = await importAll(all)
        if (typeof imported === 'string') return imported
        const records = await run(
          model,
          1,
          () => ({
            modelId: model.spec.id,
            prompt: instruction,
            edit: { imageId: imported.ids[0], referenceIds: imported.ids.slice(1) },
          }),
          options?.abortSignal,
        )
        if (typeof records === 'string') return records
        const images = await publish(records, alt ?? instruction, ref)
        return {
          images,
          message: `Redrawn with ${model.spec.name} in ${Math.round(records[0].durationMs / 1000)}s. The new picture is in the reply and in the Images tab; the original was not changed.`,
        }
      },
    }),
  }
}
