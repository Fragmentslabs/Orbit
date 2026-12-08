import { describe, expect, it } from "vitest"
import { prepareForSpeech } from "./index"

const pt = (text: string) => prepareForSpeech(text, { language: "pt" })
const en = (text: string) => prepareForSpeech(text, { language: "en" })

describe("markup removal (parity with speechText of the shared package)", () => {
  it.each([
    ["```js\nconst x = 1\n```\nDepois do código.", "Depois do código."],
    ["Antes\n```\nnunca lido", "Antes"],
    ["Rode `npm test` agora.", "Rode npm test agora."],
    ["Veja [a documentação](https://example.com/docs) hoje.", "Veja a documentação hoje."],
    ["![logo](https://x.io/a.png) Orbit", "logo Orbit"],
    ["Acesse https://example.com/a?b=1 e pronto.", "Acesse e pronto."],
    ["# Título\nTexto", "Título\nTexto"],
    ["> citação\nresposta", "citação\nresposta"],
    ["- um\n- dois\n* três\n+ quatro", "um\ndois\ntrês\nquatro"],
    ["1. primeiro\n2) segundo", "primeiro\nsegundo"],
    ["Isto é **forte** e *itálico* e ~~riscado~~.", "Isto é forte e itálico e riscado."],
    ["__negrito__ e _itálico_", "negrito e itálico"],
    ["| a | b |\n|---|---|\n| 1 | 2 |", "a, b\num, dois"],
    ["Linha um\n\n\nLinha dois", "Linha um\nLinha dois"],
  ])("pt %j", (input, expected) => expect(pt(input)).toBe(expected))

  it("never reads fenced code, even when the fence is still open while streaming", () => {
    expect(pt("Ok.\n```ts\nlet a = 1")).toBe("Ok.")
    expect(pt("~~~\nfoo\n~~~\nFim")).toBe("Fim")
  })
})

describe("markup removal beyond speechText", () => {
  it.each([
    ["Texto <b>forte</b> e <br/> quebra", "Texto forte e\nquebra"],
    ["<!-- nota --> visível", "visível"],
    ["Fale com joao@example.com hoje", "Fale com um e-mail hoje"],
    ["Abra src/lib/voice/index.ts agora", "Abra index.ts agora"],
    ["Abra /usr/local/bin/orbit agora", "Abra orbit agora"],
    ["Abra ~/projetos/app/main.py.", "Abra main.py."],
    [String.raw`Abra C:\Users\ana\notas.txt agora`, "Abra notas.txt agora"],
    ["commit 85c0f4ad corrigiu", "commit hash corrigiu"],
    ["id 123e4567-e89b-12d3-a456-426614174000 ok", "id identificador ok"],
    ["Sem emoji 🎉🚀 aqui 👍🏽", "Sem emoji aqui"],
    ["snake_case_name continua", "snake case name continua"],
    ["Veja [1] e [^2] ok", "Veja e ok"],
    ["&amp; e &lt;", "e e menor que"],
    ["“aspas” e ‘simples’", "aspas e 'simples'"],
  ])("pt %j", (input, expected) => expect(pt(input)).toBe(expected))

  it("speaks 'link' only when a link was the whole message", () => {
    expect(pt("https://example.com/a")).toBe("link")
    expect(en("<https://example.com>")).toBe("link")
    expect(pt("Veja https://example.com")).toBe("Veja")
    expect(pt("```code```")).toBe("")
  })

  it("uses the English hints in English", () => {
    expect(en("Mail joao@example.com now")).toBe("Mail an email address now")
    expect(en("commit 85c0f4ad done")).toBe("commit hash done")
  })

  it("keeps dates, decimals and slashes between numbers from being mistaken for paths", () => {
    expect(pt("Em 07/12/2026 foram 3/4")).toBe("Em sete de dezembro de dois mil e vinte e seis foram três quartos")
  })
})
