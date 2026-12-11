/** Sizes a new frame can start from, grouped the way a designer looks for them. */
export interface FramePreset {
  /** Device or format name: the same in every language. */
  name: string
  w: number
  h: number
}

export interface FrameGroup {
  /** i18n key of the group's label. */
  labelKey: string
  presets: FramePreset[]
}

export const FRAME_GROUPS: FrameGroup[] = [
  {
    labelKey: "design.frames.phone",
    presets: [
      { name: "iPhone 16", w: 393, h: 852 },
      { name: "Android", w: 360, h: 800 },
    ],
  },
  { labelKey: "design.frames.tablet", presets: [{ name: "iPad", w: 820, h: 1180 }] },
  {
    labelKey: "design.frames.desktop",
    presets: [
      { name: "Desktop", w: 1440, h: 900 },
      { name: "Laptop", w: 1280, h: 800 },
    ],
  },
  { labelKey: "design.frames.presentation", presets: [{ name: "Slide 16:9", w: 1920, h: 1080 }] },
  {
    labelKey: "design.frames.social",
    presets: [
      { name: "Post 1:1", w: 1080, h: 1080 },
      { name: "Story 9:16", w: 1080, h: 1920 },
    ],
  },
]

/** The size of a frame made with no preset. */
export const CUSTOM_FRAME: FramePreset = { name: "Frame", w: 600, h: 400 }

/** The empty document of a new frame: a white page the person (or the agent) fills in. */
export function frameDocument(title: string): string {
  const safe = title.replace(/[<>&"]/g, "")
  return (
    `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<title>${safe}</title>\n<style>html,body{margin:0;min-height:100%}body{background:#fff;font-family:system-ui,sans-serif}</style>\n</head>\n<body>\n</body>\n</html>\n`
  )
}

/** A file name for a new frame that no other file of the canvas uses. */
export function frameFileName(taken: Iterable<string>): string {
  const used = new Set(Array.from(taken, (name) => name.toLowerCase()))
  for (let i = 0; i < 1000; i += 1) {
    const name = `frame-${Date.now().toString(36)}${i ? `-${i}` : ""}.html`
    if (!used.has(name)) return name
  }
  return `frame-${Math.random().toString(36).slice(2, 10)}.html`
}

/** Where a new frame goes: to the right of the others, aligned with the top of the first one. */
export function nextFramePosition(boards: { x: number; y: number; w: number }[], gap = 80): { x: number; y: number } {
  if (boards.length === 0) return { x: 0, y: 0 }
  return {
    x: Math.round(Math.max(...boards.map((b) => b.x + b.w)) + gap),
    y: Math.round(Math.min(...boards.map((b) => b.y))),
  }
}
