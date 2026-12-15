import type { ImageAspect } from "@shared/image-gen"

/** Pixels to add on each side of a picture. */
export interface Padding {
  top: number
  right: number
  bottom: number
  left: number
}

/** What the "Expand" tool offers: a target proportion, or a share of the picture on every side. */
export type ExpandTarget = ImageAspect | "around-25" | "around-50"

export const EXPAND_TARGETS: ExpandTarget[] = ["16:9", "4:3", "1:1", "3:4", "9:16", "around-25", "around-50"]

const ratioOf = (aspect: ImageAspect): number => {
  const [w, h] = aspect.split(":").map(Number)
  return w / h
}

/**
 * The padding that takes a `width`×`height` picture to the target, split evenly on both sides
 * (growing only: a picture is never cropped by this tool). Null when it already matches.
 */
export function paddingFor(width: number, height: number, target: ExpandTarget): Padding | null {
  if (target === "around-25" || target === "around-50") {
    const share = target === "around-25" ? 0.25 : 0.5
    const x = Math.round((width * share) / 2)
    const y = Math.round((height * share) / 2)
    return { top: y, bottom: y, left: x, right: x }
  }
  const ratio = ratioOf(target)
  const current = width / height
  if (Math.abs(current - ratio) < 0.01) return null
  if (ratio > current) {
    const extra = Math.round(height * ratio - width)
    const left = Math.floor(extra / 2)
    return { top: 0, bottom: 0, left, right: extra - left }
  }
  const extra = Math.round(width / ratio - height)
  const top = Math.floor(extra / 2)
  return { left: 0, right: 0, top, bottom: extra - top }
}

/** A few ready-made looks. The text is what the model reads, in English. */
export interface ImageStyle {
  id: string
  prompt: string
}

export const IMAGE_STYLES: ImageStyle[] = [
  { id: "photo", prompt: "realistic photograph, natural light, sharp focus, 35mm" },
  { id: "cinematic", prompt: "cinematic film still, dramatic lighting, shallow depth of field, anamorphic" },
  { id: "watercolor", prompt: "watercolor painting, soft washes, visible paper texture" },
  { id: "oil", prompt: "oil painting, visible brush strokes, rich colours" },
  { id: "anime", prompt: "anime illustration, clean line art, vibrant colours" },
  { id: "render3d", prompt: "3D render, soft studio lighting, smooth materials" },
  { id: "pixel", prompt: "pixel art, limited palette, crisp pixels" },
  { id: "sketch", prompt: "pencil sketch, hand-drawn, graphite shading on paper" },
  { id: "flat", prompt: "flat vector illustration, simple shapes, minimal palette" },
]

/**
 * The prompt that is sent when the assistant is off: the person's words plus the style,
 * in the shape the model reads best.
 */
export function withStyle(prompt: string, style: ImageStyle | undefined, kind: "natural" | "keywords", editing: boolean): string {
  const text = prompt.trim()
  if (!style) return text
  if (editing) return text ? `${text}. Render it as: ${style.prompt}.` : `Redraw the picture as: ${style.prompt}.`
  return kind === "keywords" ? `${text}, ${style.prompt}` : `${text}. Style: ${style.prompt}.`
}

/** What a picture attached to the composer is for; the model is told in the prompt. */
export type ReferenceRole = "reference" | "character" | "environment" | "style" | "object"

export const REFERENCE_ROLES: ReferenceRole[] = ["reference", "character", "environment", "style", "object"]

const ROLE_PHRASE: Record<Exclude<ReferenceRole, "reference">, string> = {
  character: "the character",
  environment: "the environment",
  style: "the visual style to follow",
  object: "an object to include",
}

/**
 * One sentence per picture that has a role ("Image 1 is the character."). Pictures left as plain
 * references say nothing: the model already treats them as references. Empty when no role is set.
 */
export function describeReferences(roles: ReferenceRole[]): string {
  const lines: string[] = []
  roles.forEach((role, index) => {
    if (role !== "reference") lines.push(`Image ${index + 1} is ${ROLE_PHRASE[role]}.`)
  })
  return lines.join(" ")
}

/** "@2" in the prompt names the second attached picture: the model reads it as "image 2". */
export function resolveMentions(prompt: string, count: number): string {
  return prompt.replace(/@(\d)\b/g, (whole, digit: string) => {
    const n = Number(digit)
    return n >= 1 && n <= count ? `image ${n}` : whole
  })
}

/** How closely the result follows the attached picture, in words anybody can choose. */
export type ReferenceStrength = "loose" | "balanced" | "faithful"

export const REFERENCE_STRENGTHS: ReferenceStrength[] = ["loose", "balanced", "faithful"]

/**
 * What each level means for a model. A model that redraws from the picture (`img2img`) has a real
 * knob: the share of the picture that is noised again. One that follows an instruction
 * (`instruct`) has none, so the level is said in the prompt.
 */
export function referenceStrength(
  level: ReferenceStrength,
  mode: "instruct" | "img2img",
): { strength?: number; hint?: string } {
  if (mode === "img2img") return { strength: level === "loose" ? 0.85 : level === "balanced" ? 0.65 : 0.4 }
  if (level === "loose") return { hint: "Use the reference picture only as loose inspiration; the result may differ a lot from it." }
  if (level === "faithful") return { hint: "Stay very close to the reference picture: same subject, composition, colours and details." }
  return {}
}

/** How closely the picture follows the words: only models that use guidance have this knob. */
export type PromptStrength = "free" | "balanced" | "strict"

export const PROMPT_STRENGTHS: PromptStrength[] = ["free", "balanced", "strict"]

/** The guidance for a level, relative to what the model is tuned for; undefined when it has none to tune. */
export function promptGuidance(level: PromptStrength, modelDefault: number): number | undefined {
  if (modelDefault <= 1) return undefined
  const factor = level === "free" ? 0.55 : level === "strict" ? 1.5 : 1
  return Math.round(modelDefault * factor * 10) / 10
}

/** How much work goes into a picture: fewer steps are quicker and rougher, more take longer. */
/** The most steps a model may be asked for, whatever its own default. */
const MAX_STEPS = 50

/** Round numbers the step picker snaps to, so every model gets a tidy ladder. */
const STEP_LADDER = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 16, 20, 24, 25, 30, 40, 50]

/** How the choices relate to the model's own default: half, three quarters, itself, one and a half, double. */
const STEP_FACTORS = [0.5, 0.75, 1, 1.5, 2]

function nearestOnLadder(value: number): number {
  return STEP_LADDER.reduce((best, step) => (Math.abs(step - value) < Math.abs(best - value) ? step : best), STEP_LADDER[0])
}

/**
 * The fixed step choices for a model whose own default is `modelDefault`, ascending. The default
 * itself is always one of them; the rest are round numbers around it (4 -> 2, 3, 4, 6, 8).
 */
export function stepOptions(modelDefault: number): number[] {
  const own = Math.min(MAX_STEPS, Math.max(1, Math.round(modelDefault)))
  const options = new Set(STEP_FACTORS.map((factor) => (factor === 1 ? own : nearestOnLadder(own * factor))))
  return [...options].sort((a, b) => a - b)
}

/** The steps to use: the person's saved choice when it is still one of the options, else the model's own. */
export function pickSteps(saved: number | undefined, modelDefault: number): number {
  const options = stepOptions(modelDefault)
  return saved !== undefined && options.includes(saved) ? saved : options.includes(Math.round(modelDefault)) ? Math.round(modelDefault) : options[0]
}

/**
 * A few words of composition for pictures 2..N when the assistant is off and the model would
 * otherwise draw almost the same picture every time (distilled models barely vary with the seed).
 * The first picture is always exactly what was asked.
 */
const COMPOSITION_HINTS = [
  "wide shot",
  "close-up",
  "low angle",
  "seen from above",
  "backlit, golden hour",
  "overcast, moody light",
  "candid moment",
]

export function variationHint(index: number): string | undefined {
  return index <= 0 ? undefined : COMPOSITION_HINTS[(index - 1) % COMPOSITION_HINTS.length]
}

export function withVariationHint(prompt: string, index: number, kind: "natural" | "keywords"): string {
  const hint = variationHint(index)
  if (!hint) return prompt
  return kind === "keywords" ? `${prompt}, ${hint}` : `${prompt} (${hint})`
}
