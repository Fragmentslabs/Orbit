import type { AbbreviationEntry, Lexicon, ScaleEntry, UnitEntry } from "./lexicon"

const u = (one: string, many: string, feminine = false): UnitEntry => ({ one, many, ...(feminine ? { feminine } : {}) })
const abbr = (literal: string, spoken: string, extra: Partial<AbbreviationEntry> = {}): AbbreviationEntry => ({ literal, spoken, ...extra })

const big = (one: string, many: string): ScaleEntry => ({ spoken: many, one, big: true })
const same = (word: string) => u(word, word)
const per = (a: UnitEntry, b: string) => u(`${a.one} por ${b}`, `${a.many} por ${b}`, a.feminine)
const km = u("quilômetro", "quilômetros")
const m = u("metro", "metros")
const byte = (prefix: string) => u(`${prefix}byte`, `${prefix}bytes`)
const bit = (prefix: string) => u(`${prefix}bit`, `${prefix}bits`)
const second = u("segundo", "segundos")

/** Brazilian Portuguese: every spoken word of the normaliser lives in this table. */
export const lexiconPt: Lexicon = {
  lang: "pt",
  words: {
    and: "e", or: "ou", percent: "por cento", by: "por", to: "a", times: "vezes", timeOne: "vez", version: "versão",
    dot: "ponto", plus: "mais", orMore: "ou mais", hash: "número", hashtag: "hashtag", at: "arroba", slash: "barra",
    approx: "aproximadamente", over: "sobre", noon: "meio-dia", midnight: "meia-noite", oclock: "", oh: "", hundred: "",
    am: "da manhã", pm: "da tarde", minus: "menos",
  },
  hints: { email: "um e-mail", hash: "hash", id: "identificador", link: "link", path: "um caminho" },
  months: ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
  units: {
    km, m, cm: u("centímetro", "centímetros"), mm: u("milímetro", "milímetros"),
    "km²": u("quilômetro quadrado", "quilômetros quadrados"), "m²": u("metro quadrado", "metros quadrados"),
    kg: u("quilograma", "quilogramas"), g: u("grama", "gramas"), mg: u("miligrama", "miligramas"),
    l: u("litro", "litros"), L: u("litro", "litros"), ml: u("mililitro", "mililitros"), mL: u("mililitro", "mililitros"),
    GB: byte("giga"), MB: byte("mega"), KB: byte("quilo"), kB: byte("quilo"), TB: byte("tera"), PB: byte("peta"),
    Gb: bit("giga"), Mb: bit("mega"), Kb: bit("quilo"), kb: bit("quilo"),
    "MB/s": per(byte("mega"), "segundo"), "GB/s": per(byte("giga"), "segundo"),
    Mbps: per(bit("mega"), "segundo"), Gbps: per(bit("giga"), "segundo"), kbps: per(bit("quilo"), "segundo"), Kbps: per(bit("quilo"), "segundo"),
    ms: u("milissegundo", "milissegundos"), s: second, min: u("minuto", "minutos"), h: u("hora", "horas", true),
    "°C": u("grau Celsius", "graus Celsius"), "ºC": u("grau Celsius", "graus Celsius"),
    "°F": u("grau Fahrenheit", "graus Fahrenheit"), "ºF": u("grau Fahrenheit", "graus Fahrenheit"), "°": u("grau", "graus"),
    "km/h": per(km, "hora"), "m/s": per(m, "segundo"),
    Hz: same("hertz"), kHz: same("quilohertz"), MHz: same("megahertz"), GHz: same("gigahertz"),
    W: u("watt", "watts"), kW: u("quilowatt", "quilowatts"), MW: u("megawatt", "megawatts"), kWh: u("quilowatt-hora", "quilowatts-hora"),
    V: u("volt", "volts"), px: u("pixel", "pixels"), dpi: u("ponto por polegada", "pontos por polegada"),
    fps: u("quadro por segundo", "quadros por segundo"), rpm: u("rotação por minuto", "rotações por minuto", true),
    kcal: u("quilocaloria", "quilocalorias", true),
  },
  currencies: {
    "R$": { one: "real", many: "reais", centOne: "centavo", centMany: "centavos" },
    "US$": { one: "dólar", many: "dólares", centOne: "centavo", centMany: "centavos" },
    $: { one: "dólar", many: "dólares", centOne: "centavo", centMany: "centavos" },
    "€": { one: "euro", many: "euros", centOne: "centavo", centMany: "centavos" },
    "£": { one: "libra", many: "libras", centOne: "centavo", centMany: "centavos", feminine: true },
  },
  moneyScales: {
    mil: { spoken: "mil", big: false },
    milhão: big("milhão", "milhões"), milhões: big("milhão", "milhões"), mi: big("milhão", "milhões"),
    bilhão: big("bilhão", "bilhões"), bilhões: big("bilhão", "bilhões"), bi: big("bilhão", "bilhões"),
    trilhão: big("trilhão", "trilhões"), trilhões: big("trilhão", "trilhões"),
  },
  symbols: [
    ["===", "igual a"], ["==", "igual a"], ["!=", "diferente de"], ["<->", "seta nos dois sentidos"], ["<=", "menor ou igual a"],
    [">=", "maior ou igual a"], ["=>", "seta"], ["->", "seta"], ["<-", "seta para a esquerda"], ["=", "igual a"], ["&", "e"],
    ["≠", "diferente de"], ["≤", "menor ou igual a"], ["≥", "maior ou igual a"], ["≈", "aproximadamente"], ["±", "mais ou menos"],
    ["×", "vezes"], ["÷", "dividido por"], ["→", "seta"], ["←", "seta para a esquerda"], ["↔", "seta nos dois sentidos"],
    ["<", "menor que"], [">", "maior que"], ["−", "menos"], ["∞", "infinito"], ["°", "graus"],
  ],
  slashPairs: [["e/ou", "e ou"]],
  abbreviations: [
    abbr("Dr.", "Doutor"), abbr("Dra.", "Doutora"), abbr("Sr.", "Senhor"), abbr("Sra.", "Senhora"), abbr("Srta.", "Senhorita"),
    abbr("Prof.", "Professor"), abbr("Profa.", "Professora"), abbr("etc.", "etcétera", { endsSentence: true }),
    abbr("ex.:", "por exemplo:"), abbr("Ex.:", "Por exemplo:"), abbr("ex.", "por exemplo"), abbr("p.ex.", "por exemplo"),
    abbr("e.g.", "por exemplo"), abbr("i.e.", "isto é"), abbr("vs.", "versus"), abbr("vs", "versus"), abbr("aprox.", "aproximadamente"),
    abbr("obs.:", "observação:"), abbr("Obs.:", "Observação:"), abbr("nº", "número"), abbr("Nº", "Número"), abbr("n.º", "número"),
    abbr("pág.", "página"), abbr("págs.", "páginas"), abbr("Ltda.", "Limitada", { endsSentence: true }),
    abbr("a.C.", "antes de Cristo", { endsSentence: true }), abbr("d.C.", "depois de Cristo", { endsSentence: true }),
    abbr("máx.", "máximo"), abbr("mín.", "mínimo"), abbr("tel.", "telefone"), abbr("ref.", "referência"), abbr("Av.", "Avenida"),
  ],
  feminineNouns: [
    "hora", "horas", "vez", "vezes", "semana", "semanas", "pessoa", "pessoas", "página", "páginas", "linha", "linhas",
    "tarefa", "tarefas", "mensagem", "mensagens", "pasta", "pastas", "palavra", "palavras", "opção", "opções", "etapa", "etapas",
  ],
  fractions: {
    2: ["meio", "meios"], 3: ["terço", "terços"], 4: ["quarto", "quartos"], 5: ["quinto", "quintos"], 6: ["sexto", "sextos"],
    7: ["sétimo", "sétimos"], 8: ["oitavo", "oitavos"], 9: ["nono", "nonos"], 10: ["décimo", "décimos"],
  },
}
