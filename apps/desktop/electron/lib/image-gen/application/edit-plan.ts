import type { GenerateRequest, ImageModelSpec, ImageRecord } from '@shared/image-gen'
import { ImageEngineError } from '../domain/errors'
import {
  compositeOver,
  createRaster,
  expandCanvas,
  featherMask,
  fitWorkingSize,
  isEmptyMask,
  resizeMask,
  resizeRaster,
  type Mask,
  type Raster,
} from '../domain/raster'
import type { EditInputs } from '../ports/engine'
import type { ImageCodecPort } from '../ports/codec'
import type { ImageLibraryPort } from '../ports/storage'

/** What the model is told when the person only asks to grow the picture. */
export const EXPAND_PROMPT = 'Extend the picture naturally in every new area, keeping the same scene, style, lighting and perspective.'

const DEFAULT_STRENGTH = 0.65
const MAX_EXPAND = 4096

export interface EditPlan {
  parent: ImageRecord
  prompt: string
  /** Size the model runs at. */
  width: number
  height: number
  inputs: EditInputs
  /** Turns what the model returned into the picture to keep. */
  finish: (png: Uint8Array) => Uint8Array
}

/** Sizes of a pad, validated. */
function checkedPadding(expand: NonNullable<NonNullable<GenerateRequest['edit']>['expand']>) {
  const values = [expand.top, expand.right, expand.bottom, expand.left]
  if (values.some((v) => !Number.isInteger(v) || v < 0 || v > MAX_EXPAND)) {
    throw new ImageEngineError('invalid-request', `expand must be whole pixels from 0 to ${MAX_EXPAND}`)
  }
  return values.some((v) => v > 0) ? expand : undefined
}

/**
 * Turns an edit request into what an adapter runs, the same way for every model:
 *
 *  - the picture (grown first, when asked) is resized to the model's working size;
 *  - `instruct` models receive it as the first reference, `img2img` models as the init image
 *    with the mask and a strength;
 *  - when part of the picture is marked (a selection or a new canvas area) the result is
 *    composited over the ORIGINAL outside the mask, so only that part can change whichever
 *    model ran: a model that ignores masks (it cannot do otherwise) is still contained.
 */
export async function planEdit(
  spec: ImageModelSpec,
  request: GenerateRequest,
  deps: { library: ImageLibraryPort; codec: ImageCodecPort },
): Promise<EditPlan> {
  const edit = request.edit
  const traits = spec.generator
  if (!edit || !traits) throw new ImageEngineError('invalid-request', 'there is nothing to edit')
  if (!traits.edit) throw new ImageEngineError('invalid-request', `${spec.name} cannot edit pictures`)
  const { library, codec } = deps

  const parent = await library.get(edit.imageId)
  if (!parent) throw new ImageEngineError('not-found', `image ${edit.imageId} is not in the library`)
  const source = codec.decode(await library.read(parent.id))

  // 1. The canvas and the mask, in the picture's own pixels.
  let canvas: Raster = source
  let mask: Mask | undefined
  const padding = edit.expand ? checkedPadding(edit.expand) : undefined
  if (edit.mask) {
    mask = resizeMask(codec.decodeMask(Buffer.from(edit.mask, 'base64')), source.width, source.height)
    if (isEmptyMask(mask)) throw new ImageEngineError('invalid-request', 'the selection is empty')
  }
  if (padding) {
    const grown = expandCanvas(source, padding)
    canvas = grown.canvas
    if (mask) {
      const placed = new Uint8Array(grown.mask.data)
      for (let y = 0; y < mask.height; y++) {
        for (let x = 0; x < mask.width; x++) {
          const at = (y + padding.top) * grown.mask.width + x + padding.left
          placed[at] = Math.max(placed[at], mask.data[y * mask.width + x])
        }
      }
      mask = { width: grown.mask.width, height: grown.mask.height, data: placed }
    } else {
      mask = grown.mask
    }
  }

  // 2. What the model runs on.
  const prompt = (request.prompt ?? '').trim() || (padding ? EXPAND_PROMPT : '')
  const requested = Math.max(request.width ?? 0, request.height ?? 0)
  const longSide = Math.min(requested || traits.nativeSize, traits.maxSize)
  const work = fitWorkingSize(canvas.width, canvas.height, longSide, traits.sizeMultiple)
  const workCanvas = resizeRaster(canvas, work.width, work.height)

  const inputs: EditInputs = { references: [] }
  if (traits.edit.mode === 'instruct') {
    inputs.references.push(codec.encode(workCanvas))
    const extra = edit.referenceIds ?? []
    if (1 + extra.length > traits.edit.references) {
      throw new ImageEngineError('invalid-request', `${spec.name} takes up to ${traits.edit.references} pictures at once`)
    }
    for (const id of extra) {
      const record = await library.get(id)
      if (!record) throw new ImageEngineError('not-found', `image ${id} is not in the library`)
      const raster = codec.decode(await library.read(id))
      const fit = fitWorkingSize(raster.width, raster.height, longSide, traits.sizeMultiple)
      inputs.references.push(codec.encode(resizeRaster(raster, fit.width, fit.height)))
    }
  } else {
    inputs.init = codec.encode(workCanvas)
    inputs.strength = edit.strength ?? DEFAULT_STRENGTH
    if (mask) inputs.mask = codec.encodeMask(resizeMask(mask, work.width, work.height))
  }

  // 3. Keep the original wherever nothing was marked.
  const marked = mask
  const finish = (png: Uint8Array): Uint8Array => {
    if (!marked) return png
    const edited = resizeRaster(codec.decode(png), canvas.width, canvas.height)
    const radius = Math.max(2, Math.round(Math.max(canvas.width, canvas.height) / 96))
    const base = createRaster(canvas.width, canvas.height)
    base.data.set(canvas.data)
    return codec.encode(compositeOver(base, edited, featherMask(marked, radius)))
  }

  return { parent, prompt, width: work.width, height: work.height, inputs, finish }
}
