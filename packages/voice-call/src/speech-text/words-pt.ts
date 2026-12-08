const ONES = ["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"]
const TENS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"]
const HUNDREDS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"]
const SCALE_ONE = ["", "mil", "milhão", "bilhão", "trilhão", "quatrilhão", "quintilhão"]
const SCALE_MANY = ["", "mil", "milhões", "bilhões", "trilhões", "quatrilhões", "quintilhões"]

function under100(n: number, feminine: boolean): string {
  if (n < 20) return feminine && n === 1 ? "uma" : feminine && n === 2 ? "duas" : ONES[n]
  const unit = n % 10
  return unit === 0 ? TENS[n / 10] : `${TENS[Math.floor(n / 10)]} e ${under100(unit, feminine)}`
}

function under1000(n: number, feminine: boolean): string {
  if (n === 100) return "cem"
  const hundreds = Math.floor(n / 100)
  const rest = n % 100
  const parts: string[] = []
  if (hundreds > 0) parts.push(feminine && hundreds >= 2 ? HUNDREDS[hundreds].replace(/os$/, "as") : HUNDREDS[hundreds])
  if (rest > 0) parts.push(under100(rest, feminine))
  return parts.join(" e ")
}

function segment(group: number, scale: number, feminine: boolean): string {
  if (scale === 0) return under1000(group, feminine)
  if (scale === 1) return group === 1 ? "mil" : `${under1000(group, false)} mil`
  return `${under1000(group, false)} ${group === 1 ? SCALE_ONE[scale] : SCALE_MANY[scale]}`
}

/**
 * Brazilian Portuguese cardinal of a non-negative integer below 10^21, or `null` above that.
 * "e" joins the LAST group only when it is below 100 or a round hundred ("mil e cem",
 * "um milhão e duzentos mil"), otherwise groups are just spaced ("mil duzentos e cinquenta").
 * `feminine` turns the final group's 1/2/hundreds feminine ("uma", "duas", "duzentas").
 */
export function integerToWordsPt(value: bigint, feminine = false): string | null {
  if (value === 0n) return ONES[0]
  const groups: number[] = []
  for (let rest = value; rest > 0n; rest /= 1000n) groups.push(Number(rest % 1000n))
  if (groups.length > SCALE_ONE.length) return null
  const segments: { value: number; text: string }[] = []
  for (let scale = groups.length - 1; scale >= 0; scale--) {
    if (groups[scale] > 0) segments.push({ value: groups[scale], text: segment(groups[scale], scale, feminine && scale === 0) })
  }
  return segments
    .map((part, index) => {
      if (index === 0) return part.text
      const linked = index === segments.length - 1 && (part.value < 100 || part.value % 100 === 0)
      return `${linked ? "e" : ""} ${part.text}`.trim()
    })
    .join(" ")
}
