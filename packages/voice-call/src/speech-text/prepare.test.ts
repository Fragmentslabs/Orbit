import { describe, expect, it } from "vitest"
import { detectLanguage, normalizeLanguage, prepareForSpeech } from "./index"

describe("language selection", () => {
  it.each([
    ["pt", "pt"], ["pt-BR", "pt"], ["PT_br", "pt"], ["en", "en"], ["en-US", "en"], ["en_GB", "en"], ["es", undefined], ["", undefined], [undefined, undefined],
  ] as const)("normalizeLanguage(%j)", (code, expected) => expect(normalizeLanguage(code)).toBe(expected))

  it.each([
    ["O arquivo tem 3,5 MB e foi alterado ontem.", "pt"],
    ["The file is 3.5 MB and it was changed yesterday.", "en"],
    ["Você já viu isso?", "pt"],
    ["Please check that this works for you.", "en"],
    ["12345", "pt"],
    ["", "pt"],
  ] as const)("detectLanguage(%j)", (text, expected) => expect(detectLanguage(text)).toBe(expected))

  it("guesses the language when none is given", () => {
    expect(prepareForSpeech("The file is 1,250 KB and it has 3.5 points.")).toBe(
      "The file is one thousand two hundred and fifty kilobytes and it has three point five points.",
    )
    expect(prepareForSpeech("O arquivo tem 1.250 KB e tem 3,5 pontos.")).toBe(
      "O arquivo tem mil duzentos e cinquenta quilobytes e tem três vírgula cinco pontos.",
    )
  })

  it("lets the explicit language win over the text", () => {
    expect(prepareForSpeech("The total is 1.250", { language: "pt" })).toBe("The total is mil duzentos e cinquenta")
    expect(prepareForSpeech("O total é 1,250", { language: "en-US" })).toBe("O total é one thousand two hundred and fifty")
  })

  it("falls back to guessing for an unsupported language code", () => {
    expect(prepareForSpeech("I have 2 cats and you have 3", { language: "fr" })).toBe("I have two cats and you have three")
  })
})

describe("realistic agent answers", () => {
  it("pt: the reference example", () => {
    expect(
      prepareForSpeech("O arquivo tem 3,5 MB e foi alterado em 07/12/2026 às 14:30, uma melhora de 15% (v1.2.3).", { language: "pt-BR" }),
    ).toBe(
      "O arquivo tem três vírgula cinco megabytes e foi alterado em sete de dezembro de dois mil e vinte e seis às quatorze horas e trinta minutos, uma melhora de quinze por cento (versão um ponto dois ponto três).",
    )
  })

  it("pt: markdown answer with code, link, list and table", () => {
    const answer = [
      "## Resultado",
      "",
      "Rodei os **12 testes** em `src/app/main.ts` e **todos passaram** em 1,5 s.",
      "",
      "- Custo: R$ 1.250,50 por mês",
      "- Prazo: 2 semanas",
      "",
      "```bash",
      "npm test",
      "```",
      "",
      "Detalhes em [relatório](https://example.com/r). Faltam 3 itens (etc.).",
    ].join("\n")
    expect(prepareForSpeech(answer, { language: "pt" })).toBe(
      [
        "Resultado",
        "Rodei os doze testes em main.ts e todos passaram em um vírgula cinco segundos.",
        "Custo: mil duzentos e cinquenta reais e cinquenta centavos por mês",
        "Prazo: duas semanas",
        "Detalhes em relatório. Faltam três itens (etcétera).",
      ].join("\n"),
    )
  })

  it("en: markdown answer", () => {
    const answer = "Done! The build took **2.5 s** at 14:30 on 2026-12-07, saving $1,250.50 (-15%). See v2.0 notes."
    expect(prepareForSpeech(answer, { language: "en" })).toBe(
      "Done! The build took two point five seconds at fourteen thirty on December seventh, twenty twenty-six, saving one thousand two hundred and fifty dollars and fifty cents (minus fifteen percent). See version two point zero notes.",
    )
  })

  it("pt: phone, version and temperature in prose", () => {
    expect(prepareForSpeech("Ligue para (11) 98888-7777; o servidor roda a 65°C com Node 20+ e Python 3.12.", { language: "pt" })).toBe(
      "Ligue para um um, nove oito oito oito oito, sete sete sete sete; o servidor roda a sessenta e cinco graus Celsius com Node vinte ou mais e Python três vírgula doze.",
    )
  })
})

describe("sentence-level safety", () => {
  const samples = [
    "Olá! Tudo bem? Sim… Claro; vamos.",
    "O preço é R$ 10,00. Pague em 2x. Dr. Silva chega às 9h30! Leia https://example.com/x. Fim.",
    "Item 1: abra; item 2: feche, e depois — respire.",
    "Texto com    espaços   múltiplos\n\n\ne linhas   em branco.",
    "Resultado: 12/12/2026 → 14:30 (≈ 3,5 MB) & mais; veja ex.: caso #7.",
    "Wait... 100% sure? Yes: 3.5 km/h, e.g. 2x faster. Done.",
  ]

  it.each(samples)("keeps sentence punctuation and never emits double spaces: %j", (sample) => {
    const out = prepareForSpeech(sample)
    expect(out).not.toMatch(/ {2}/)
    expect(out).not.toMatch(/ [,.;:!?]/)
    expect(out).not.toMatch(/(^|\n) /)
    expect(out).not.toMatch(/ \n|\n /)
    expect(out).not.toMatch(/\d/)
  })

  it("keeps the sentence boundaries downstream splitting relies on", () => {
    expect(prepareForSpeech("Passou! Era 1 teste. Agora são 2? Sim; 3.", { language: "pt" })).toBe(
      "Passou! Era um teste. Agora são dois? Sim; três.",
    )
    expect(prepareForSpeech("A: 5.\nB: 6.", { language: "pt" })).toBe("A: cinco.\nB: seis.")
  })

  it("returns an empty string for empty or markup-only input", () => {
    expect(prepareForSpeech("")).toBe("")
    expect(prepareForSpeech("   \n  ")).toBe("")
    expect(prepareForSpeech("---")).toBe("")
    expect(prepareForSpeech("🎉🎉")).toBe("")
  })
})

describe("idempotence", () => {
  const inputs = [
    "O arquivo tem 3,5 MB e foi alterado em 07/12/2026 às 14:30, uma melhora de 15% (v1.2.3).",
    "R$ 1.250,50, R$ 2 mil, US$ 5, 1º lugar, 2ª vez, 10-20, 1920x1080, 25°C, 100 km/h",
    "The file is 3.5 MB, changed on 12/25/2026 at 2:30 PM — a 15% gain ($5.50) in v1.2.3, e.g. 2x.",
    "# Título\n\n- **item** com `código`\n| a | b |\n|---|---|\n```js\nx()\n```\nhttps://example.com e joao@x.com, etc. Dr. Silva vs. Souza",
    "GPT-5, A4, MP3, H2O, i18n, C++, C#, #12, @ana, TCP/IP, e/ou, 24/7, 1/2, 18+",
    "(11) 99999-9999 CPF 123.456.789-10 192.168.0.1 123456789012 commit 85c0f4ad",
    "Ok. 🎉 Resultado → sucesso ≠ falha ≤ 3 ≥ 1 & mais; ~5 ou 50%?",
  ]

  it.each(inputs)("prepare(prepare(x)) === prepare(x): %j", (input) => {
    for (const language of ["pt", "en", undefined]) {
      const once = prepareForSpeech(input, { language })
      expect(prepareForSpeech(once, { language })).toBe(once)
    }
  })
})

describe('prepareForSpeech link fallback', () => {
  it('says "link" for a text that is only a link, unless the caller is streaming sentences', () => {
    expect(prepareForSpeech('https://www.biography.com/musicians', { language: 'pt' })).not.toBe('')
    expect(prepareForSpeech('https://www.biography.com/musicians', { language: 'pt', linkFallback: false })).toBe('')
  })
})
