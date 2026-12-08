import { useCallback, useEffect, useRef, useState } from "react"
import {
  POLISH_UNDO_MS,
  decidePolishSwap,
  isUndoAvailable,
  shouldRequestPolish,
  type PolishUndo,
} from "@/src/lib/dictation-polish"
import { voiceApi } from "@/src/lib/voice-ipc"

/**
 * Optional polish of a finished dictation. The raw text is already in the field; this
 * asks main for the cleaned version and swaps it in only if the field was not touched.
 * The undo chip lives until the next change of the field or a few seconds.
 */
export function useDictationPolish(options: {
  enabled: boolean
  /** Speech language (`auto` or empty = unknown). */
  language: string
  /** Model of the chat the dictation is for ("same as the chat" auxiliary setting). */
  model?: { providerId: string; modelId: string } | null
  value: string
  setValue: (next: string) => void
}) {
  const { enabled, language, value, setValue, model } = options
  const [undo, setUndo] = useState<PolishUndo | null>(null)
  // The request outlives the render that started it: it must read the field NOW.
  const valueRef = useRef(value)
  const setValueRef = useRef(setValue)
  useEffect(() => {
    valueRef.current = value
    setValueRef.current = setValue
  })

  /** `base`: field before the dictation; `raw`: dictated text; `applied`: field value written for it. */
  const polishAfterFinal = useCallback(
    (base: string, raw: string, applied: string) => {
      if (!shouldRequestPolish(enabled, raw)) return
      void voiceApi
        .polish({ text: raw, language: language && language !== "auto" ? language : undefined, model: model ?? undefined })
        .then((result) => {
          const swap = decidePolishSwap({ current: valueRef.current, applied, base, result })
          if (swap.kind !== "replace") return
          setValueRef.current(swap.next)
          setUndo(swap.undo)
        })
        .catch(() => {
          // Fail open: the raw dictation stays.
        })
    },
    [enabled, language, model],
  )

  // Any keystroke (the field no longer equals the polished text) dismisses the chip.
  useEffect(() => {
    if (undo && !isUndoAvailable(value, undo)) setUndo(null)
  }, [value, undo])

  useEffect(() => {
    if (!undo) return
    const timer = setTimeout(() => setUndo(null), POLISH_UNDO_MS)
    return () => clearTimeout(timer)
  }, [undo])

  const undoPolish = useCallback(() => {
    if (!undo || !isUndoAvailable(valueRef.current, undo)) return
    setValueRef.current(undo.original)
    setUndo(null)
  }, [undo])

  return { canUndo: undo !== null, polishAfterFinal, undoPolish }
}
