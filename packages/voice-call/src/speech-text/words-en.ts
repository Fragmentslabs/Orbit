const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
const SCALES = ["", "thousand", "million", "billion", "trillion", "quadrillion", "quintillion"]

function under100(n: number): string {
  if (n < 20) return ONES[n]
  const unit = n % 10
  return unit === 0 ? TENS[n / 10] : `${TENS[Math.floor(n / 10)]}-${ONES[unit]}`
}

function under1000(n: number): string {
  const hundreds = Math.floor(n / 100)
  const rest = n % 100
  if (hundreds === 0) return under100(rest)
  return rest === 0 ? `${ONES[hundreds]} hundred` : `${ONES[hundreds]} hundred and ${under100(rest)}`
}

/** Two-digit number in English words, exported for the year and time readers. */
export function smallToWordsEn(n: number): string {
  return under100(n)
}

/**
 * English cardinal of a non-negative integer below 10^21, or `null` above that. Uses the
 * British "and": "one thousand two hundred and fifty", "two thousand and twenty-six".
 */
export function integerToWordsEn(value: bigint): string | null {
  if (value === 0n) return ONES[0]
  const groups: number[] = []
  for (let rest = value; rest > 0n; rest /= 1000n) groups.push(Number(rest % 1000n))
  if (groups.length > SCALES.length) return null
  const segments: { value: number; text: string }[] = []
  for (let scale = groups.length - 1; scale >= 0; scale--) {
    const group = groups[scale]
    if (group > 0) segments.push({ value: group, text: scale === 0 ? under1000(group) : `${under1000(group)} ${SCALES[scale]}` })
  }
  return segments
    .map((part, index) => (index > 0 && index === segments.length - 1 && part.value < 100 ? `and ${part.text}` : part.text))
    .join(" ")
}
