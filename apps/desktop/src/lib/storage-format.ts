const UNITS = ["B", "KB", "MB", "GB", "TB"]

/** 1536 → "1.5 KB". Base 1024, one decimal from MB up, none below. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  const exponent = Math.min(UNITS.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** exponent
  return `${exponent >= 2 ? value.toFixed(1) : Math.round(value)} ${UNITS[exponent]}`
}
