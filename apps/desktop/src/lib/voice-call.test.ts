import { describe, expect, it } from "vitest"
import type { ChatMessage } from "@shared/chat"
import {
  callSpeech,
  captionIndexAt,
  captionLines,
  detectVoiceDelivery,
  isCallOwner,
  isSpeech,
  isVoiceContinue,
  normalizeSpeech,
  speechPieceText,
  speechText,
  spokenDigest,
  spokenDigestParts,
  spokenPrefix,
  takeSpeakable,
  turnEnded,
} from "./voice-call"

describe("turnEnded", () => {
  it("silence before any speech does not end the turn", () => {
    expect(turnEnded({ heardSpeech: false, lastSpeechAt: 0, now: 10_000, silenceMs: 900 })).toBe(false)
  })

  it("ends only after the configured silence", () => {
    expect(turnEnded({ heardSpeech: true, lastSpeechAt: 1000, now: 1800, silenceMs: 900 })).toBe(false)
    expect(turnEnded({ heardSpeech: true, lastSpeechAt: 1000, now: 1900, silenceMs: 900 })).toBe(true)
  })
})

describe("takeSpeakable", () => {
  it("delivers only complete sentences while the reply arrives", () => {
    const text = "Abre às oito. Fecha às"
    const first = takeSpeakable(text, 0, false)
    expect(first.chunk).toBe("Abre às oito.")
    expect(takeSpeakable(text, first.next, false)).toEqual({ chunk: "", next: first.next })
  })

  it("once the reply is finished, it delivers the rest", () => {
    const text = "Abre às oito. Fecha às dez"
    const first = takeSpeakable(text, 0, false)
    expect(takeSpeakable(text, first.next, true).chunk).toBe("Fecha às dez")
  })

  it("does not cut a decimal number in half", () => {
    expect(takeSpeakable("Custa 3.50 reais", 0, false).chunk).toBe("")
  })
})

describe("spokenPrefix", () => {
  it("reveals the text in proportion to the audio, always at the end of a word", () => {
    expect(spokenPrefix("Primeira frase dita.", 0)).toBe("")
    expect(spokenPrefix("Primeira frase dita.", 0.5)).toBe("Primeira frase")
    expect(spokenPrefix("Primeira frase dita.", 1)).toBe("Primeira frase dita.")
  })

  it("at the end, it shows the last whole word instead of cutting it", () => {
    expect(spokenPrefix("Uma frase", 0.9)).toBe("Uma frase")
  })

  it("an invalid fraction reveals nothing", () => {
    expect(spokenPrefix("Uma frase", Number.NaN)).toBe("")
  })
})

describe("speechPieceText", () => {
  it("splits the text by words without overlapping or leaving a gap", () => {
    const text = "Uma frase um pouco maior para dividir"
    const pieces = [0, 1, 2].map((index) => speechPieceText(text, index, 3))
    expect(pieces.join(" ")).toBe(text)
  })

  it("a chunk outside the range returns no text", () => {
    expect(speechPieceText("Uma frase", 3, 3)).toBe("")
    expect(speechPieceText("", 0, 2)).toBe("")
  })
})

describe("captionLines", () => {
  it("cuts into short lines, always at the end of a word", () => {
    const normalized = normalizeSpeech("A primeira linha tem um tamanho curto e a segunda continua.")
    const lines = captionLines(normalized, 20)
    expect(lines.map((line) => line.text)).toEqual([
      "A primeira linha tem",
      "um tamanho curto e a",
      "segunda continua.",
    ])
    expect(lines.every((line) => line.text.length <= 20)).toBe(true)
    for (const line of lines) expect(normalized.slice(line.start, line.end).trim()).toBe(line.text)
  })

  it("normalizes breaks and spaces before measuring", () => {
    expect(normalizeSpeech("  Uma   frase\ncom   espaços  ")).toBe("Uma frase com espaços")
    expect(captionLines("  Uma   frase\ncom   espaços  ", 10).map((line) => line.text)).toEqual([
      "Uma frase",
      "com",
      "espaços",
    ])
  })

  it("empty text does not become a line", () => {
    expect(captionLines("", 20)).toEqual([])
    expect(captionLines("   \n ", 20)).toEqual([])
  })
})

describe("captionIndexAt", () => {
  it("the next line only takes over when its first letter starts", () => {
    const lines = captionLines("A primeira linha tem um tamanho curto e a segunda continua.", 20)
    expect(captionIndexAt(lines, 0)).toBe(0)
    expect(captionIndexAt(lines, 20)).toBe(0)
    expect(captionIndexAt(lines, 21)).toBe(1)
    expect(captionIndexAt(lines, 41)).toBe(1)
    expect(captionIndexAt(lines, 42)).toBe(2)
    expect(captionIndexAt(lines, 1000)).toBe(2)
  })
})

describe("speechText", () => {
  it("strips the formatting and whatever only makes sense on screen", () => {
    const md = "## Resumo\n- **Abre** às 8\n- veja [o site](https://x.com)\n```js\nconst a = 1\n```\nFim `ok`"
    expect(speechText(md)).toBe("Resumo\nAbre às 8\nveja o site\nFim ok")
  })
})

describe("callSpeech", () => {
  const msg = (parts: unknown[]) => ({ id: "m", role: "assistant", createdAt: 0, parts }) as unknown as ChatMessage

  it("with no tools, the whole reply is the lead (spoken while streaming)", () => {
    const speech = callSpeech(msg([{ type: "reasoning", text: "pensando" }, { type: "text", text: "Abre às oito." }]))
    expect(speech).toEqual({ lead: "Abre às oito.", hasTool: false, final: null, rest: "" })
  })

  it("with tools, the narration in the middle is not spoken; the ending is", () => {
    const speech = callSpeech(
      msg([
        { type: "text", text: "Deixa eu pesquisar isso." },
        { type: "tool", tool: "web_search" },
        { type: "text", text: "Agora vou ler o primeiro resultado com calma." },
        { type: "tool", tool: "web_fetch" },
        { type: "reasoning", text: "ok" },
        { type: "text", text: "Abre às oito e fecha às dez." },
      ]),
    )
    expect(speech.hasTool).toBe(true)
    // The waiting sentence stays complete (the tool closed it) and goes to the speech right away.
    expect(takeSpeakable(speech.lead, 0, false).chunk).toBe("Deixa eu pesquisar isso.")
    expect(speech.final).toBe("Abre às oito e fecha às dez.")
  })

  it("the compaction summary is never spoken", () => {
    const summary = { ...msg([{ type: "text", text: "Summary of the conversation so far:\n\nUser prefers brief replies." }]), summary: true }
    expect(callSpeech(summary as ChatMessage)).toEqual({ lead: "", hasTool: false, final: null, rest: "" })
  })

  it("ended on a tool: there is no final reply to speak", () => {
    expect(callSpeech(msg([{ type: "text", text: "Vou ver." }, { type: "tool", tool: "x" }])).final).toBeNull()
  })

  it("engine text does not count, and reasoning leaked into <think> disappears", () => {
    const speech = callSpeech(
      msg([
        { type: "text", text: "nudge interno", source: "nudge" },
        { type: "text", text: "<think>preciso checar a agenda</think>Abre às oito. <think>talvez" },
      ]),
    )
    expect(speech.lead).toBe("Abre às oito. ")
  })
})

describe("isSpeech", () => {
  it("starting requires more volume than continuing (hysteresis)", () => {
    expect(isSpeech(0.25, false)).toBe(false)
    expect(isSpeech(0.25, true)).toBe(true)
    expect(isSpeech(0.1, true)).toBe(false)
  })

  it("in a noisy room, continuing requires getting above the noise", () => {
    // Noise of 0.2: the continuation threshold goes up to 0.32.
    expect(isSpeech(0.25, true, 0.2)).toBe(false)
    expect(isSpeech(0.33, true, 0.2)).toBe(true)
    // Never above the starting threshold.
    expect(isSpeech(0.35, true, 0.9)).toBe(true)
  })
})

describe("isCallOwner", () => {
  it("only the owner session is the owner", () => {
    expect(isCallOwner({ callSessionId: "s1", sessionId: "s1" })).toBe(true)
    expect(isCallOwner({ callSessionId: "s1", sessionId: "s2" })).toBe(false)
    expect(isCallOwner({ callSessionId: "s1", sessionId: undefined })).toBe(false)
    expect(isCallOwner({ callSessionId: null, sessionId: "s1" })).toBe(false)
  })
})

describe("spokenDigest", () => {
  const long = (word: string, n: number) => Array.from({ length: n }, () => word).join(" ")

  it("lets a short answer through whole", () => {
    expect(spokenDigest("Abre às oito. Fecha às dez.")).toBe("Abre às oito. Fecha às dez.")
  })

  it("says the opening of each long paragraph, leaving the rest on the screen", () => {
    const text = `Teto é a cantora. ${long("detalhe", 50)}.\n\nOutro Teto é o rapper. ${long("mais", 50)}.`
    const spoken = spokenDigest(text)
    expect(spoken).toContain("Teto é a cantora.")
    expect(spoken).toContain("Outro Teto é o rapper.")
    expect(spoken).not.toContain("detalhe")
    expect(spoken).not.toContain("mais")
  })

  it("does not change what was released while the text grows", () => {
    const text = `Primeira frase. ${long("x", 50)}. Terceira.\nOutra linha.`
    for (let end = 16; end < text.length; end += 9) {
      const before = spokenDigest(text.slice(0, end))
      expect(spokenDigest(text).startsWith(before.trimEnd().slice(0, 15))).toBe(true)
    }
  })
})

describe("spokenDigest never loses text", () => {
  it("keeps a line whole when it has dots inside words, decimals and versions", () => {
    const line = "Veja em www.exemplo.com.br/a.b que a versão 3.5 saiu em v2.3.1, com 3.5 milhões de cópias."
    expect(spokenDigest(line)).toBe(line)
  })

  it("a dot inside a word is not the end of a sentence", () => {
    const text = `Fonte biography.com/musicians/michael-jackson é boa. ${Array.from({ length: 60 }, () => "x").join(" ")}.`
    expect(spokenDigest(text)).toBe("Fonte biography.com/musicians/michael-jackson é boa. ")
  })
})

describe("speechText drops addresses and references", () => {
  it("removes a bare www address as it does an http one", () => {
    expect(speechText("Veja www.exemplo.com.br/a.b agora")).toBe("Veja agora")
    expect(speechText("Veja https://exemplo.com/a agora")).toBe("Veja agora")
  })

  it("removes numbered references but keeps a link's own text", () => {
    expect(speechText("Nasceu em 1958 [1](https://x.com/a) e [2, 3] morreu em 2009.")).toBe("Nasceu em 1958 e morreu em 2009.")
    expect(speechText("Veja [a biografia](https://x.com/bio) dele")).toBe("Veja a biografia dele")
  })
})

describe("voice delivery", () => {
  it("reads the mode from the person's own words, or null when they did not say", () => {
    expect(detectVoiceDelivery("conta uma história")).toBe("all")
    expect(detectVoiceDelivery("lê tudo pra mim")).toBe("all")
    expect(detectVoiceDelivery("read it all")).toBe("all")
    expect(detectVoiceDelivery("só na tela")).toBe("screen")
    expect(detectVoiceDelivery("não lê isso")).toBe("screen")
    expect(detectVoiceDelivery("resume falando")).toBe("digest")
    expect(detectVoiceDelivery("que horas abre o mercado?")).toBeNull()
  })

  it("only a pure 'continue' command counts, not a sentence that starts with it", () => {
    expect(isVoiceContinue("continua")).toBe(true)
    expect(isVoiceContinue("lê o resto")).toBe(true)
    expect(isVoiceContinue("read the rest")).toBe(true)
    expect(isVoiceContinue("continua a história que eu gostei")).toBe(false)
  })
})

describe("spokenDigest by delivery", () => {
  const long = (word: string, n: number) => Array.from({ length: n }, () => word).join(" ")

  it("all: says the whole long answer", () => {
    const text = `Abre às oito. ${long("detalhe", 60)}. ${long("mais", 70)}.`
    expect(spokenDigest(text, "all")).toBe(text)
    expect(spokenDigestParts(text, "all").rest).toBe("")
  })

  it("screen: says nothing and leaves everything on the screen", () => {
    const text = "Abre às oito. Fecha às dez."
    expect(spokenDigest(text, "screen")).toBe("")
    expect(spokenDigestParts(text, "screen")).toEqual({ spoken: "", rest: text })
  })

  it("digest: says the opening of each line and hands back exactly what it withheld", () => {
    const text = `Teto é a cantora. ${long("detalhe", 50)}.\n\nOutro Teto é o rapper. ${long("mais", 50)}.`
    const parts = spokenDigestParts(text, "digest")
    expect(parts.spoken).toContain("Teto é a cantora.")
    expect(parts.spoken).toContain("Outro Teto é o rapper.")
    expect(parts.rest).toContain("detalhe")
    expect(parts.rest).toContain("mais")
    expect(parts.rest).not.toContain("Teto é a cantora.")
    expect(spokenDigest(text)).toBe(parts.spoken)
  })
})

describe("callSpeech by delivery", () => {
  const msg = (parts: unknown[]) => ({ id: "m", role: "assistant", createdAt: 0, parts }) as unknown as ChatMessage
  const long = (word: string, n: number) => Array.from({ length: n }, () => word).join(" ")

  it("hands back what the voice cut in rest, for 'read the rest'", () => {
    const text = `Abre às oito. ${long("detalhe", 60)}.`
    const speech = callSpeech(msg([{ type: "text", text }]))
    expect(speech.lead).toBe("Abre às oito. ")
    expect(speech.rest).toContain("detalhe")
  })

  it("all: the final answer after tools is read whole", () => {
    const tail = `Achei. ${long("detalhe", 60)}.`
    const speech = callSpeech(
      msg([{ type: "text", text: "Deixa eu ver." }, { type: "tool", tool: "web_search" }, { type: "text", text: tail }]),
      "all",
    )
    expect(speech.final).toBe(tail)
    expect(speech.rest).toBe("")
  })

  it("screen: nothing is spoken, and the whole answer is the rest", () => {
    const text = `Abre às oito. ${long("detalhe", 60)}.`
    const speech = callSpeech(msg([{ type: "text", text }]), "screen")
    expect(speech.lead).toBe("")
    expect(speech.final).toBeNull()
    expect(speech.rest).toBe(text)
  })
})

