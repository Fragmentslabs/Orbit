import { describe, expect, it } from "vitest"
import { prepareForSpeech } from "./index"

const pt = (text: string) => prepareForSpeech(text, { language: "pt" })
const table = (rows: ReadonlyArray<readonly [string, string]>) => rows

describe("numbers (pt)", () => {
  it.each(
    table([
      ["Tenho 5 gatos", "Tenho cinco gatos"],
      ["1.250 itens", "mil duzentos e cinquenta itens"],
      ["3,5 pontos", "três vírgula cinco pontos"],
      ["3.14 pontos", "três vírgula quatorze pontos"],
      ["1.250.000 pessoas", "um milhão duzentos e cinquenta mil pessoas"],
      ["12.345,67", "doze mil trezentos e quarenta e cinco vírgula sessenta e sete"],
      ["0,05 de erro", "zero vírgula zero cinco de erro"],
      ["-5 graus", "menos cinco graus"],
      ["em 2026 ficou", "em dois mil e vinte e seis ficou"],
      ["código 007", "código zero zero sete"],
      ["1 hora e 2 horas", "uma hora e duas horas"],
      ["21 pessoas e 22 vezes", "vinte e uma pessoas e vinte e duas vezes"],
      ["Total: 100.", "Total: cem."],
    ]),
  )("%j", (input, expected) => expect(pt(input)).toBe(expected))
})

describe("identifiers with digits (pt)", () => {
  it.each(
    table([
      ["use o GPT-5 hoje", "use o GPT cinco hoje"],
      ["COVID-19 voltou", "COVID dezenove voltou"],
      ["papel A4", "papel A4"],
      ["arquivo MP3", "arquivo MP3"],
      ["água H2O", "água H2O"],
      ["chave i18n", "chave i18n"],
      ["tela 4K em 3D", "tela 4K em 3D"],
      ["modelo GPT-4o rápido", "modelo GPT-4o rápido"],
    ]),
  )("%j", (input, expected) => expect(pt(input)).toBe(expected))
})

describe("ordinals, percentages, ranges (pt)", () => {
  it.each(
    table([
      ["1º lugar", "primeiro lugar"],
      ["2ª vez", "segunda vez"],
      ["21º andar", "vigésimo primeiro andar"],
      ["15% de desconto", "quinze por cento de desconto"],
      ["3,5%", "três vírgula cinco por cento"],
      ["1 % ao mês", "um por cento ao mês"],
      ["10-20 pessoas", "dez a vinte pessoas"],
      ["de 2020-2026", "de dois mil e vinte a dois mil e vinte e seis"],
      ["10-20%", "dez a vinte por cento"],
      ["GPT-5 e 10 – 20", "GPT cinco e dez a vinte"],
      ["1920x1080", "mil novecentos e vinte por mil e oitenta"],
      ["2x mais rápido", "duas vezes mais rápido"],
      ["1x só", "uma vez só"],
      ["10x20x30", "dez por vinte por trinta"],
    ]),
  )("%j", (input, expected) => expect(pt(input)).toBe(expected))
})

describe("currency (pt)", () => {
  it.each(
    table([
      ["R$ 1.250,50", "mil duzentos e cinquenta reais e cinquenta centavos"],
      ["R$ 1", "um real"],
      ["R$ 1,00", "um real"],
      ["R$ 0,50", "cinquenta centavos"],
      ["R$ 0,01", "um centavo"],
      ["R$ 1,01", "um real e um centavo"],
      ["R$ 5,5", "cinco reais e cinquenta centavos"],
      ["R$ 2 mil", "dois mil reais"],
      ["R$ 1 mil", "mil reais"],
      ["R$ 3,5 milhões", "três vírgula cinco milhões de reais"],
      ["R$ 1 milhão", "um milhão de reais"],
      ["R$ 1000000", "um milhão de reais"],
      ["R$ 2.500.000,00", "dois milhões e quinhentos mil reais"],
      ["R$1250", "mil duzentos e cinquenta reais"],
      ["US$ 5", "cinco dólares"],
      ["$1", "um dólar"],
      ["€ 10,99", "dez euros e noventa e nove centavos"],
      ["£2", "duas libras"],
      ["-R$ 10", "menos dez reais"],
      ["custa R$ 20.", "custa vinte reais."],
    ]),
  )("%j", (input, expected) => expect(pt(input)).toBe(expected))
})

describe("dates and times (pt)", () => {
  it.each(
    table([
      ["07/12/2026", "sete de dezembro de dois mil e vinte e seis"],
      ["01/01/2027", "primeiro de janeiro de dois mil e vinte e sete"],
      ["2026-12-07", "sete de dezembro de dois mil e vinte e seis"],
      ["7-12-2026", "sete de dezembro de dois mil e vinte e seis"],
      ["dia 25/12", "dia vinte e cinco de dezembro"],
      ["vence 7/12", "vence sete de dezembro"],
      ["12/7", "doze de julho"],
      ["14:30", "quatorze horas e trinta minutos"],
      ["14:00", "quatorze horas"],
      ["01:00", "uma hora"],
      ["02:15", "duas horas e quinze minutos"],
      ["12:00", "meio-dia"],
      ["00:00", "meia-noite"],
      ["00:01", "zero horas e um minuto"],
      ["9h30", "nove horas e trinta minutos"],
      ["às 9h", "às nove horas"],
      ["2:30 PM", "quatorze horas e trinta minutos"],
      ["12:00 AM", "meia-noite"],
      ["00:01:30", "um minuto e trinta segundos"],
      ["01:02:03", "uma hora, dois minutos e três segundos"],
      ["31/02", "trinta e um sobre dois"],
      ["13:75", "treze:setenta e cinco"],
    ]),
  )("%j", (input, expected) => expect(pt(input)).toBe(expected))

  it("never turns small fractions into dates", () => {
    expect(pt("1/2 xícara e 3/4 do total e 2/3")).toBe("um meio xícara e três quartos do total e dois terços")
  })

  it("reads 24/7 as a phrase", () => expect(pt("suporte 24/7")).toBe("suporte vinte e quatro por sete"))
})

describe("units (pt)", () => {
  it.each(
    table([
      ["1 km", "um quilômetro"],
      ["2 km", "dois quilômetros"],
      ["0 km", "zero quilômetros"],
      ["1,5 km", "um vírgula cinco quilômetros"],
      ["10km", "dez quilômetros"],
      ["5m", "cinco metros"],
      ["20 cm", "vinte centímetros"],
      ["3,5 MB", "três vírgula cinco megabytes"],
      ["1 GB", "um gigabyte"],
      ["512 KB", "quinhentos e doze quilobytes"],
      ["2 TB", "dois terabytes"],
      ["16 ms", "dezesseis milissegundos"],
      ["30s", "trinta segundos"],
      ["1 min", "um minuto"],
      ["2h", "duas horas"],
      ["1h", "uma hora"],
      ["25°C", "vinte e cinco graus Celsius"],
      ["1 °C", "um grau Celsius"],
      ["-5°C", "menos cinco graus Celsius"],
      ["451°F", "quatrocentos e cinquenta e um graus Fahrenheit"],
      ["100 km/h", "cem quilômetros por hora"],
      ["5 m/s", "cinco metros por segundo"],
      ["440 Hz", "quatrocentos e quarenta hertz"],
      ["2,4 GHz", "dois vírgula quatro gigahertz"],
      ["60 fps", "sessenta quadros por segundo"],
      ["300 dpi", "trezentos pontos por polegada"],
      ["100 px", "cem pixels"],
      ["5 kW", "cinco quilowatts"],
      ["10 Mbps", "dez megabits por segundo"],
      ["5-10 min", "cinco a dez minutos"],
      ["10 km/dia", "dez quilômetros por dia"],
      ["80 m²", "oitenta metros quadrados"],
      ["7 kg", "sete quilogramas"],
      ["250 ml", "duzentos e cinquenta mililitros"],
    ]),
  )("%j", (input, expected) => expect(pt(input)).toBe(expected))

  it("reads a spaced single-letter unit but not a letter that starts a word", () => {
    expect(pt("opção 5 m ou 3 l e 5 meses")).toBe("opção cinco metros ou três litros e cinco meses")
    expect(pt("leva 2,5 s")).toBe("leva dois vírgula cinco segundos")
  })

  it("does not treat 1990s as seconds", () => expect(pt("anos 1990s")).toBe("anos 1990s"))
})

describe("digit strings and versions (pt)", () => {
  it.each(
    table([
      ["(11) 99999-9999", "um um, nove nove nove nove nove, nove nove nove nove"],
      ["+55 11 99999-9999", "mais cinco cinco, um um, nove nove nove nove nove, nove nove nove nove"],
      ["99999-9999", "nove nove nove nove nove, nove nove nove nove"],
      ["CEP 01310-100", "CEP zero um três um zero, um zero zero"],
      ["CPF 123.456.789-10", "CPF um dois três, quatro cinco seis, sete oito nove, um zero"],
      ["123456789012", "um dois três, quatro cinco seis, sete oito nove, zero um dois"],
      ["v1.2.3", "versão um ponto dois ponto três"],
      ["V2", "versão dois"],
      ["versão 2.0 saiu", "versão dois ponto zero saiu"],
      ["1.2.3", "um ponto dois ponto três"],
      ["192.168.0.1", "cento e noventa e dois ponto cento e sessenta e oito ponto zero ponto um"],
    ]),
  )("%j", (input, expected) => expect(pt(input)).toBe(expected))
})

describe("symbols and abbreviations (pt)", () => {
  it.each(
    table([
      ["a & b", "a e b"],
      ["1 + 1 = 2", "um mais um igual a dois"],
      ["a ≠ b", "a diferente de b"],
      ["x ≤ 3 e y ≥ 4", "x menor ou igual a três e y maior ou igual a quatro"],
      ["a < b e c > d", "a menor que b e c maior que d"],
      ["A → B", "A seta B"],
      ["a != b e a == b", "a diferente de b e a igual a b"],
      ["Node 18+", "Node dezoito ou mais"],
      ["C++ e C#", "C mais mais e C sharp"],
      ["pedido #12", "pedido número doze"],
      ["use #orbit", "use hashtag orbit"],
      ["fale com @ana", "fale com arroba ana"],
      ["sim/não", "sim ou não"],
      ["e/ou", "e ou"],
      ["TCP/IP", "TCP barra IP"],
      ["2 * 3", "dois vezes três"],
      ["50% a mais", "cinquenta por cento a mais"],
      ["Dr. Silva e Sra. Souza", "Doutor Silva e Senhora Souza"],
      ["Prof. Ana", "Professor Ana"],
      ["frutas, etc. Depois.", "frutas, etcétera. Depois."],
      ["maçã, pera etc.", "maçã, pera etcétera."],
      ["ex.: um caso", "por exemplo: um caso"],
      ["e.g. isto", "por exemplo isto"],
      ["i.e. aquilo", "isto é aquilo"],
      ["A vs B", "A versus B"],
      ["nº 5", "número cinco"],
      ["Casa — jardim", "Casa, jardim"],
    ]),
  )("%j", (input, expected) => expect(pt(input)).toBe(expected))
})
