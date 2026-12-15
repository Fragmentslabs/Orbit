/**
 * Turns whatever the person dropped or pasted into a PNG the engine can read (8-bit, not
 * interlaced), capped so a 40-megapixel photo does not become a 120 MB request.
 */
const MAX_SIDE = 2048

export async function fileToPngBase64(file: Blob, maxSide = MAX_SIDE): Promise<string> {
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext("2d")
    if (!context) throw new Error("canvas is not available")
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL("image/png").split(",")[1]
  } finally {
    bitmap.close()
  }
}

/** The pictures in a drop or a paste (other files are ignored). */
export function imageFilesOf(data: DataTransfer | null): File[] {
  return data ? Array.from(data.files).filter((file) => file.type.startsWith("image/")) : []
}
