type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export interface AcpConfigOption {
  id: string
  category?: string
  currentValue?: string
  options: { value: string; name: string }[]
}

export function parseConfigOptions(raw: unknown): AcpConfigOption[] {
  if (!Array.isArray(raw)) return []
  const out: AcpConfigOption[] = []
  for (const item of raw) {
    if (!isRecord(item) || typeof item.id !== 'string' || !Array.isArray(item.options)) continue
    out.push({
      id: item.id,
      ...(typeof item.category === 'string' ? { category: item.category } : {}),
      ...(typeof item.currentValue === 'string' ? { currentValue: item.currentValue } : {}),
      options: item.options
        .filter(isRecord)
        .filter((o) => typeof o.value === 'string')
        .map((o) => ({ value: o.value as string, name: typeof o.name === 'string' ? o.name : (o.value as string) })),
    })
  }
  return out
}
