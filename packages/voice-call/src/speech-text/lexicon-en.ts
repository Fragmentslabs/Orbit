import type { AbbreviationEntry, Lexicon, UnitEntry } from "./lexicon"

const u = (one: string, many: string): UnitEntry => ({ one, many })
const abbr = (literal: string, spoken: string, extra: Partial<AbbreviationEntry> = {}): AbbreviationEntry => ({ literal, spoken, ...extra })

const same = (word: string) => u(word, word)
const per = (a: UnitEntry, b: string) => u(`${a.one} per ${b}`, `${a.many} per ${b}`)
const km = u("kilometer", "kilometers")
const m = u("meter", "meters")
const byte = (prefix: string) => u(`${prefix}byte`, `${prefix}bytes`)
const bit = (prefix: string) => u(`${prefix}bit`, `${prefix}bits`)

/** English: every spoken word of the normaliser lives in this table. */
export const lexiconEn: Lexicon = {
  lang: "en",
  words: {
    and: "and", or: "or", percent: "percent", by: "by", to: "to", times: "times", timeOne: "time", version: "version",
    dot: "point", plus: "plus", orMore: "or more", hash: "number", hashtag: "hashtag", at: "at", slash: "slash",
    approx: "approximately", over: "over", noon: "noon", midnight: "midnight", oclock: "o'clock", oh: "oh", hundred: "hundred",
    am: "a m", pm: "p m", minus: "minus",
  },
  hints: { email: "an email address", hash: "hash", id: "identifier", link: "link", path: "a path" },
  months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  units: {
    km, m, cm: u("centimeter", "centimeters"), mm: u("millimeter", "millimeters"),
    "km²": u("square kilometer", "square kilometers"), "m²": u("square meter", "square meters"),
    kg: u("kilogram", "kilograms"), g: u("gram", "grams"), mg: u("milligram", "milligrams"),
    l: u("liter", "liters"), L: u("liter", "liters"), ml: u("milliliter", "milliliters"), mL: u("milliliter", "milliliters"),
    GB: byte("giga"), MB: byte("mega"), KB: byte("kilo"), kB: byte("kilo"), TB: byte("tera"), PB: byte("peta"),
    Gb: bit("giga"), Mb: bit("mega"), Kb: bit("kilo"), kb: bit("kilo"),
    "MB/s": per(byte("mega"), "second"), "GB/s": per(byte("giga"), "second"),
    Mbps: per(bit("mega"), "second"), Gbps: per(bit("giga"), "second"), kbps: per(bit("kilo"), "second"), Kbps: per(bit("kilo"), "second"),
    ms: u("millisecond", "milliseconds"), s: u("second", "seconds"), min: u("minute", "minutes"), h: u("hour", "hours"),
    "°C": u("degree Celsius", "degrees Celsius"), "ºC": u("degree Celsius", "degrees Celsius"),
    "°F": u("degree Fahrenheit", "degrees Fahrenheit"), "ºF": u("degree Fahrenheit", "degrees Fahrenheit"), "°": u("degree", "degrees"),
    "km/h": per(km, "hour"), "m/s": per(m, "second"), mph: u("mile per hour", "miles per hour"),
    Hz: same("hertz"), kHz: same("kilohertz"), MHz: same("megahertz"), GHz: same("gigahertz"),
    W: u("watt", "watts"), kW: u("kilowatt", "kilowatts"), MW: u("megawatt", "megawatts"), kWh: u("kilowatt hour", "kilowatt hours"),
    V: u("volt", "volts"), px: u("pixel", "pixels"), dpi: u("dot per inch", "dots per inch"),
    fps: u("frame per second", "frames per second"), rpm: u("revolution per minute", "revolutions per minute"),
    kcal: u("kilocalorie", "kilocalories"), ft: u("foot", "feet"), mi: u("mile", "miles"), lb: u("pound", "pounds"), oz: u("ounce", "ounces"),
  },
  currencies: {
    "R$": { one: "real", many: "reais", centOne: "centavo", centMany: "centavos" },
    "US$": { one: "dollar", many: "dollars", centOne: "cent", centMany: "cents" },
    $: { one: "dollar", many: "dollars", centOne: "cent", centMany: "cents" },
    "€": { one: "euro", many: "euros", centOne: "cent", centMany: "cents" },
    "£": { one: "pound", many: "pounds", centOne: "penny", centMany: "pence" },
  },
  moneyScales: {
    thousand: { spoken: "thousand", big: false }, k: { spoken: "thousand", big: false }, K: { spoken: "thousand", big: false },
    million: { spoken: "million", big: true }, m: { spoken: "million", big: true }, M: { spoken: "million", big: true },
    billion: { spoken: "billion", big: true }, bn: { spoken: "billion", big: true }, B: { spoken: "billion", big: true },
    trillion: { spoken: "trillion", big: true },
  },
  symbols: [
    ["===", "equals"], ["==", "equals"], ["!=", "is not equal to"], ["<->", "double arrow"], ["<=", "less than or equal to"],
    [">=", "greater than or equal to"], ["=>", "arrow"], ["->", "arrow"], ["<-", "left arrow"], ["=", "equals"], ["&", "and"],
    ["≠", "is not equal to"], ["≤", "less than or equal to"], ["≥", "greater than or equal to"], ["≈", "approximately"],
    ["±", "plus or minus"], ["×", "times"], ["÷", "divided by"], ["→", "arrow"], ["←", "left arrow"], ["↔", "double arrow"],
    ["<", "less than"], [">", "greater than"], ["−", "minus"], ["∞", "infinity"], ["°", "degrees"],
  ],
  slashPairs: [["and/or", "and or"]],
  abbreviations: [
    abbr("Dr.", "Doctor"), abbr("Mr.", "Mister"), abbr("Mrs.", "Missus"), abbr("Ms.", "Miz"), abbr("Prof.", "Professor"),
    abbr("etc.", "et cetera", { endsSentence: true }), abbr("e.g.", "for example"), abbr("i.e.", "that is"), abbr("vs.", "versus"),
    abbr("vs", "versus"), abbr("approx.", "approximately"), abbr("No.", "number", { beforeDigit: true }),
    abbr("Inc.", "Incorporated", { endsSentence: true }), abbr("Ltd.", "Limited", { endsSentence: true }),
    abbr("max.", "maximum"), abbr("min.", "minimum"), abbr("ref.", "reference"), abbr("Jr.", "Junior"),
  ],
  feminineNouns: [],
  fractions: {
    2: ["half", "halves"], 3: ["third", "thirds"], 4: ["quarter", "quarters"], 5: ["fifth", "fifths"], 6: ["sixth", "sixths"],
    7: ["seventh", "sevenths"], 8: ["eighth", "eighths"], 9: ["ninth", "ninths"], 10: ["tenth", "tenths"],
  },
}
