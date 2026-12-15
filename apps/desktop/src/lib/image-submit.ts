import type { ImageEditRequest, ImageModelInfo } from "@shared/image-gen"
import i18n from "@/src/i18n"
import { imageApi, imageErrorMessage } from "@/src/lib/image-ipc"
import {
  describeReferences,
  promptGuidance,
  referenceStrength,
  resolveMentions,
  withStyle,
  withVariationHint,
  type ImageStyle,
  type PromptStrength,
  type ReferenceRole,
  type ReferenceStrength,
} from "@/src/lib/image-edit"
import { useImageStore } from "@/src/stores/image-store"

export interface SubmitOptions {
  model: ImageModelInfo
  /** What the person typed. */
  prompt: string
  negative?: string
  size?: { width: number; height: number }
  /** How many pictures to make from the same request. */
  count: number
  mode: "generate" | "edit" | "expand"
  edit?: ImageEditRequest
  style?: ImageStyle
  /** The chat model that rewrites the prompt; null/undefined = send what was typed. */
  writer?: { providerId: string; modelId: string } | null
  /** The role of each attached picture, in the order they are attached (edited one first). */
  roles?: ReferenceRole[]
  /** How closely the result follows the attached pictures. */
  reference?: ReferenceStrength
  /** How closely the result follows the words (only for models that use guidance). */
  promptStrength?: PromptStrength
  /** Make the pictures of one request differ from each other (on by default). */
  variety?: boolean
  /** Sampling steps; omitted = the model's own. */
  steps?: number
}

/**
 * The one path every request takes. Each picture of a batch is its own turn: when the chat
 * model writes the prompt it writes it once PER picture (told which of N it is, so they come
 * apart), and without it the 2nd..Nth get a few words of composition, because a model that
 * barely reacts to the seed would otherwise draw the same picture N times. A failed rewrite
 * never blocks the request (the typed text goes instead and the person is told).
 * Returns the ids of the queued jobs.
 */
export async function submitImages(options: SubmitOptions): Promise<string[]> {
  const { model, style, mode } = options
  const store = useImageStore.getState()
  const traits = model.spec.generator
  const kind = traits?.promptStyle ?? "natural"
  const editing = mode !== "generate"
  const typed = options.prompt.trim()
  const pictures = (options.roles ?? []).length

  // What the pictures are for, said in words the model reads; "@2" in the text names a picture.
  const words = resolveMentions(typed, pictures)
  const instruct = traits?.edit?.mode === "instruct"
  const roleText = instruct ? describeReferences(options.roles ?? []) : ""
  const level = options.reference ?? "balanced"
  const strength = pictures > 0 && traits?.edit ? referenceStrength(level, traits.edit.mode) : {}
  const edit = options.edit && strength.strength !== undefined ? { ...options.edit, strength: strength.strength } : options.edit
  const extras = [roleText, strength.hint].filter(Boolean).join(" ")
  const guidance = traits ? promptGuidance(options.promptStrength ?? "balanced", traits.defaults.guidance) : undefined

  const total = Math.max(1, options.count)
  const state: { failure: string | null } = { failure: null }

  const promptFor = async (index: number): Promise<{ prompt: string; userPrompt?: string }> => {
    const plain = () => {
      const base = withStyle(words, style, kind, editing)
      const full = extras ? `${base}${base ? " " : ""}${extras}` : base
      const varied = mode === "generate" && options.variety !== false && total > 1 ? withVariationHint(full, index, kind) : full
      return { prompt: varied }
    }
    if (!options.writer || (!typed && mode !== "expand")) return plain()
    const result = await imageApi.improvePrompt({
      imageModelId: model.spec.id,
      text: [words, extras].filter(Boolean).join("\n\n"),
      mode,
      imageId: edit?.imageId,
      mask: edit?.mask,
      style: style?.prompt,
      variation: mode === "generate" && options.variety !== false && total > 1 ? { index, total } : undefined,
      writer: options.writer,
    })
    if (result.ok) return { prompt: result.prompt, userPrompt: typed || undefined }
    state.failure ??= result.message
    return plain()
  }

  // Written side by side: the rewrites do not depend on each other.
  const written = await Promise.all(Array.from({ length: total }, (_, i) => promptFor(i)))
  if (state.failure) store.fail(i18n.t("imageStudio.improveFailed", { reason: state.failure }))

  const ids: string[] = []
  for (const { prompt, userPrompt } of written) {
    try {
      const { jobId } = await imageApi.generate({
        modelId: model.spec.id,
        prompt,
        userPrompt,
        negativePrompt: traits?.negativePrompt ? options.negative : undefined,
        guidance,
        steps: options.steps,
        ...options.size,
        edit,
      })
      store.startJob(jobId, "generate", userPrompt ?? typed)
      ids.push(jobId)
    } catch (err) {
      store.fail(imageErrorMessage(err))
      break
    }
  }
  return ids
}
