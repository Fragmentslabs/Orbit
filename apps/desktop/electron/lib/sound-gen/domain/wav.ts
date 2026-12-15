/**
 * Duration of a RIFF/WAVE file, in milliseconds, read from its header (0 when it is not a
 * readable WAV). The runtime writes a plain PCM WAV, so the `fmt ` byte rate and the `data`
 * size are all it takes.
 */
export function wavDurationMs(wav: Uint8Array): number {
  if (wav.length < 44) return 0
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const tag = (at: number) => String.fromCharCode(wav[at]!, wav[at + 1]!, wav[at + 2]!, wav[at + 3]!)
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return 0
  let byteRate = 0
  let offset = 12
  while (offset + 8 <= wav.length) {
    const id = tag(offset)
    const size = view.getUint32(offset + 4, true)
    const body = offset + 8
    if (id === 'fmt ' && body + 12 <= wav.length) byteRate = view.getUint32(body + 8, true)
    if (id === 'data') {
      return byteRate > 0 ? Math.round((Math.min(size, wav.length - body) / byteRate) * 1000) : 0
    }
    offset = body + size + (size % 2)
  }
  return 0
}
