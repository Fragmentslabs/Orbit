import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { AudioLines, Hand, HeadphoneOff, Headphones, Phone, PhoneOff } from "lucide-react"
import type { WorkspaceMode } from "@/lib/workspace-context"
import { DictationWave } from "@/src/components/dictation-wave"
import { useVoiceCallHost } from "@/src/components/voice-call-host"
import { readTtsEngine, useVoiceStatus } from "@/src/hooks/use-speak"
import { useCallEngine } from "@/src/hooks/use-call-engine"
import { dictationSupported, resolveVoiceSttSettings, voiceTargetReady } from "@/src/lib/dictation"
import { isCallOwner } from "@/src/lib/voice-call"
import { useAppSettings } from "@/src/stores/app-settings"
import { useSettingsUi } from "@/src/stores/settings-ui"
import { useVoiceActivity } from "@/src/stores/voice-activity"
import { cn } from "@/lib/utils"
import { Hint } from "@/components/ui/hint"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { DictationQuickSettings } from "@/src/components/dictation-quick-settings"
import type { CallTurnConfig } from "@/electron/lib/voice-call/protocol"
import { popoverHeld } from "@/src/lib/popover-lock"
import { DictationSetup } from "@/src/components/dictation-setup"
import { Truncate } from "@/components/ui/truncated-text"

/** How long the error notice stays in view after the call drops. */
const ERROR_VISIBLE_MS = 6000

const CALL_UNLOCKED_KEY = "orbit.voice.callUnlocked"
/** How long the call button is highlighted right after the setup unlocks it. */
const UNLOCK_HIGHLIGHT_MS = 5000

function readUnlockedFlag(): boolean {
  try {
    return localStorage.getItem(CALL_UNLOCKED_KEY) === "1"
  } catch {
    return false
  }
}

/**
 * The call button is hidden until the voice setup has been done once (the popover on the
 * microphone is the front door). Once seen working it stays offered — even if a model is
 * removed later, in which case the click reopens the setup instead of vanishing — and the
 * moment it appears after a setup it is highlighted for a few seconds.
 */
function useCallUnlock(loaded: boolean, sttReady: boolean) {
  const [flag, setFlag] = useState(readUnlockedFlag)
  const [justUnlocked, setJustUnlocked] = useState(false)
  const sawMissing = useRef(false)

  useEffect(() => {
    if (!loaded) return
    if (!sttReady) {
      sawMissing.current = true
      return
    }
    if (!flag) {
      try {
        localStorage.setItem(CALL_UNLOCKED_KEY, "1")
      } catch {
        // without storage it is just re-derived from the status next time
      }
      setFlag(true)
    }
    if (sawMissing.current) {
      sawMissing.current = false
      setJustUnlocked(true)
    }
  }, [loaded, sttReady, flag])

  useEffect(() => {
    if (!justUnlocked) return
    const timer = setTimeout(() => setJustUnlocked(false), UNLOCK_HIGHLIGHT_MS)
    return () => clearTimeout(timer)
  }, [justUnlocked])

  return { unlocked: flag || (loaded && sttReady), justUnlocked }
}

/** What the two controls need to know about the voice engine before
 *  offering the call. */
function useVoiceCallSetup() {
  const settings = useAppSettings((s) => s.settings)
  const callEnabled = (settings as unknown as { voice?: { call?: { enabled?: boolean } } }).voice?.call?.enabled ?? true
  const stt = resolveVoiceSttSettings(settings)
  const ttsEngine = readTtsEngine((settings as unknown as { voice?: unknown }).voice)
  const { status, tts } = useVoiceStatus(callEnabled && stt.enabled, ttsEngine)
  const sttReady = voiceTargetReady(status, stt.engine, stt.modelId)
  // A call needs both halves: it listens (speech model) and it answers aloud (reading voice).
  const ready = sttReady && tts.ready
  const { unlocked, justUnlocked } = useCallUnlock(status !== null, sttReady)
  const openSettings = useSettingsUi((s) => s.openSettings)
  // Common dictation recording: the microphone is busy, so the call is not
  // offered until the dictation ends (the slot goes back to being "Send").
  const dictating = useVoiceActivity((s) => s.listening && !s.inCall)
  const available = callEnabled && stt.enabled && dictationSupported() && unlocked
  return { callEnabled, sttEnabled: stt.enabled, ready, openSettings, dictating, available, justUnlocked }
}

/**
 * Local control, used by the overlay: it has its own session and its own
 * window, outside the main window host.
 */
export function useVoiceCallControl({
  sessionId,
  submit,
  model,
  turn,
}: {
  sessionId?: string
  submit: (text: string) => boolean
  model?: { providerId: string; modelId: string } | null
  turn?: () => CallTurnConfig
}) {
  const setup = useVoiceCallSetup()
  const { ready, openSettings, available, dictating, callEnabled, sttEnabled, justUnlocked } = setup
  const call = useCallEngine({ sessionId, submit, model, turn })
  const { error, dismissError, active, hangUp, start: startCall } = call

  useEffect(() => {
    if (!error) return
    const timer = setTimeout(dismissError, ERROR_VISIBLE_MS)
    return () => clearTimeout(timer)
  }, [error, dismissError])

  // They turned the call (or the dictation) off in the preferences in the middle of it: it ends.
  useEffect(() => {
    if (active && (!callEnabled || !sttEnabled)) hangUp()
  }, [active, callEnabled, sttEnabled, hangUp])

  const start = useCallback(() => {
    if (!ready) {
      openSettings("voice")
      return
    }
    startCall()
  }, [ready, openSettings, startCall])

  return {
    call,
    ready,
    justUnlocked,
    start,
    /** The "Send" slot shows the call (the button, or the "hang up" during it). */
    inSlot: active || (available && !dictating),
  }
}

export type VoiceCallControlState = ReturnType<typeof useVoiceCallControl>

/**
 * Main window control: it reads the call from the global host and only shows the
 * panel in the conversation that owns it. In the others, the call button stays blocked
 * and leads to the call in progress.
 */
export function useHostedVoiceCallControl({
  sessionId,
  mode,
  submit,
  createCallSession,
}: {
  sessionId?: string
  mode: WorkspaceMode
  submit: (text: string) => boolean
  /**
   * Call from a new chat: it creates (and selects) the session that is going to be
   * the owner of the call. Without that the submit would have `sessionId` undefined and the
   * `sendMessage` would fall into the active session — the chat that happens to be open.
   */
  createCallSession?: () => Promise<{ sessionId: string; submit?: (text: string) => boolean } | undefined>
}) {
  const setup = useVoiceCallSetup()
  const { ready, openSettings, available, dictating, callEnabled, sttEnabled, justUnlocked } = setup
  const host = useVoiceCallHost()
  const call = host.call
  const { active: callActive, hangUp } = call
  const { openCall, start: startCall } = host
  const isCallSession = isCallOwner({ callSessionId: host.callSessionId, sessionId })
  const elsewhere = callActive && !isCallSession
  const startingRef = useRef(false)

  // The host checks the session: this composer can only register if THIS
  // conversation is the owner of the call.
  const hostRegisterSubmit = host.registerSubmit
  const registerSubmit = useCallback(
    (submit: (text: string) => boolean) => hostRegisterSubmit(sessionId, submit),
    [hostRegisterSubmit, sessionId],
  )

  // They turned the call (or the dictation) off in the preferences: it ends in any
  // chat, not only in the one with the panel in view.
  useEffect(() => {
    if (callActive && (!callEnabled || !sttEnabled)) hangUp()
  }, [callActive, callEnabled, sttEnabled, hangUp])

  const start = useCallback(() => {
    if (startingRef.current) return
    void (async () => {
      startingRef.current = true
      try {
        if (elsewhere) {
          openCall()
          return
        }
        if (!ready) {
          openSettings("voice")
          return
        }
        if (sessionId) {
          startCall(sessionId, mode, submit)
          return
        }
        // New chat: the session is born NOW and the call already starts tied to it.
        // It is what prevents the first turn from falling into the chat that happens to be open.
        const created = await createCallSession?.()
        if (!created) return
        startCall(created.sessionId, mode, created.submit ?? submit)
      } catch {
        // The call simply does not start; the composer goes on normally.
      } finally {
        startingRef.current = false
      }
    })()
  }, [elsewhere, openCall, startCall, sessionId, mode, submit, createCallSession, ready, openSettings])

  return {
    call,
    ready,
    justUnlocked,
    start,
    /** The call button in the empty slot (blocked when the call belongs to another conversation). */
    inSlot: callActive || (available && !dictating),
    /** This conversation owns the call. */
    isCallSession,
    /** The call is in another conversation. */
    elsewhere,
    openCall,
    callSessionTitle: host.callSessionTitle,
    registerSubmit,
  }
}

export type HostedVoiceCallControlState = ReturnType<typeof useHostedVoiceCallControl>

/**
 * Mute for the call of this conversation: it takes the slot of the dictation button (top right of
 * the field, which hides itself during a call). Same icon as the overlay's.
 */
export function CallMuteButton({ control }: { control: HostedVoiceCallControlState }) {
  const { t } = useTranslation()
  const { call } = control
  if (!control.isCallSession || !call.active) return null
  const label = call.muted ? t("overlay.unmute") : t("overlay.mute")
  return (
    <Hint label={label} delay={300}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={call.muted}
        onClick={() => call.setMuted(!call.muted)}
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-full transition-colors",
          call.muted
            ? "bg-destructive/15 text-destructive hover:bg-destructive/25"
            : "text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
      >
        {call.muted ? <HeadphoneOff className="size-4" /> : <Headphones className="size-4" />}
      </button>
    </Hint>
  )
}

/**
 * The call button in place of "Send" (empty field): outside the call it
 * starts it; during it, it becomes the "hang up". Without the dictation engine ready it leads to
 * Preferences on the voice tab.
 */
export function VoiceCallButton({ control }: { control: HostedVoiceCallControlState }) {
  const { t } = useTranslation()
  const { call, ready, start } = control
  if (control.isCallSession && call.active) {
    return (
      <Hint label={t("voice.call.hangUp")} delay={300}>
        <button
          type="button"
          aria-label={t("voice.call.hangUp")}

          onClick={call.hangUp}
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-destructive text-white transition-colors hover:bg-destructive/90"
        >
          <PhoneOff className="size-4" />
        </button>
      </Hint>
    )
  }
  // Call in another conversation: the button does not start another one — it explains where it
  // is and leads there.
  if (control.elsewhere) {
    const label = control.callSessionTitle
      ? t("voice.call.elsewhere", { title: control.callSessionTitle })
      : t("voice.call.elsewhereOther")
    return (
      <Hint label={label} delay={300}>
        <button
          type="button"
          aria-label={label}

          onClick={start}
          className="relative flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Phone className="size-4 opacity-50" />
          <span aria-hidden className="absolute right-1 top-1 size-1.5 rounded-full bg-primary" />
        </button>
      </Hint>
    )
  }
  const label = ready ? t("voice.call.start") : t("voice.call.setup")
  const className = cn(
    "flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/85",
    // Just unlocked by the setup: a few seconds of pulse so the new button is noticed.
    control.justUnlocked && "animate-pulse ring-2 ring-primary/40 ring-offset-2 ring-offset-background",
  )
  return <CallStartButton ready={ready} start={start} label={label} className={className} />
}

/**
 * The call button outside a call. Left click starts it — or, with something missing (a model
 * was removed, or only the voice is left), opens the setup right here instead of sending the
 * person to Preferences. Right click opens the quick settings (microphone, language and the
 * pause before the agent answers); with something missing it opens the setup too.
 */
function CallStartButton({
  ready,
  start,
  label,
  className,
}: {
  ready: boolean
  start: () => void
  label: string
  className: string
}) {
  const { t } = useTranslation()
  const [panel, setPanel] = useState<"setup" | "quick" | null>(null)
  // What the popover shows while it fades out (closing sets `panel` to null, and rendering the
  // other panel in that moment flashes it).
  const lastPanel = useRef<"setup" | "quick">("setup")
  if (panel) lastPanel.current = panel
  const openSettings = useSettingsUi((s) => s.openSettings)
  const close = useCallback(() => setPanel(null), [])
  const more = useCallback(() => {
    setPanel(null)
    openSettings("voice")
  }, [openSettings])
  // The setup finished: nothing left to show.
  useEffect(() => {
    if (ready) setPanel((current) => (current === "setup" ? null : current))
  }, [ready])

  return (
    <Popover
      open={panel === "quick" || (panel === "setup" && !ready)}
      onOpenChange={(next) => {
        if (!next && popoverHeld()) return
        setPanel(next && !ready ? "setup" : null)
      }}
    >
      <Hint label={label} description={ready ? t("voice.quickHint") : undefined} disabled={panel !== null} delay={300}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={label}
              onClick={ready ? start : undefined}
              onContextMenu={(event) => {
                event.preventDefault()
                setPanel(ready ? "quick" : "setup")
              }}
              className={className}
            >
              <AudioLines className="size-4" />
            </button>
          }
        />
      </Hint>
      <PopoverContent side="top" align="end" sideOffset={8} className="w-80">
        {(panel ?? lastPanel.current) === "quick" ? (
          <DictationQuickSettings variant="call" onMoreOptions={more} />
        ) : (
          <DictationSetup onDone={close} onMoreOptions={more} />
        )}
      </PopoverContent>
    </Popover>
  )
}

/** Splits a sentence into rows that fit `width`, always at a word boundary (a single huge word keeps its row). */
function wrapToWidth(text: string, width: number, measure: (value: string) => number): string[] {
  if (width <= 0) return [text]
  const rows: string[] = []
  let row = ""
  for (const word of text.split(" ")) {
    const next = row ? `${row} ${word}` : word
    if (row && measure(next) > width) {
      rows.push(row)
      row = word
    } else {
      row = next
    }
  }
  if (row) rows.push(row)
  return rows
}

/**
 * The two caption lines of the call: the top one is what is being said
 * (white) and the bottom one is the next (gray). When the speech advances, the track
 * goes up one line — the next one takes the place of the current and a new one enters below.
 *
 * A sentence longer than the width is wrapped into rows (measured, so it adapts to the panel) instead of
 * cut with an ellipsis; `progress` (0..1, how far into the current line the voice is) moves the caption
 * through those rows as the sentence is spoken.
 */
export function CallCaption({
  lines,
  current,
  progress = 0,
  className,
}: {
  lines: string[]
  current: number
  progress?: number
  className?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [fontKey, setFontKey] = useState("")
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const read = () => {
      setWidth(element.clientWidth)
      const style = getComputedStyle(element)
      setFontKey(`${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`)
    }
    read()
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const rows = useMemo(() => {
    const context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d")
    if (context && fontKey) context.font = fontKey
    const measure = (value: string) => (context && fontKey ? context.measureText(value).width : value.length * 7)
    // Small safety margin: the measured width and the laid-out one can differ by a pixel or two.
    return lines.map((line) => wrapToWidth(line, width - 2, measure))
  }, [lines, width, fontKey])

  const at = Math.max(0, Math.min(current, lines.length - 1))
  const before = rows.slice(0, at).reduce((sum, list) => sum + list.length, 0)
  const sentence = lines[at] ?? ""
  // Which row of the current sentence holds the character the voice is on.
  const offset = Math.min(sentence.length - 1, Math.floor(progress * sentence.length))
  let seen = 0
  let rowInSentence = 0
  ;(rows[at] ?? []).forEach((row, index) => {
    if (offset >= seen) rowInSentence = index
    seen += row.length + 1
  })
  const currentRow = before + rowInSentence

  const flat = rows.flat()
  return (
    <div ref={box} className={cn("h-[2.75em] min-w-0 flex-1 overflow-hidden text-xs leading-snug", className)}>
      <div
        className="transition-transform duration-200 ease-out"
        // 1.375em = leading-snug: the track goes up exactly one row at a time.
        style={{ transform: `translateY(-${(currentRow * 1.375).toFixed(3)}em)` }}
      >
        {flat.map((row, index) => (
          <div
            key={index}
            aria-hidden={index === currentRow ? undefined : true}
            className={cn(
              "h-[1.375em] overflow-hidden whitespace-nowrap transition-colors duration-200",
              index === currentRow ? "text-foreground" : "text-muted-foreground/40",
            )}
          >
            {row}
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * Call panel at the top of the field (it covers the text): the phase (listening /
 * thinking / speaking), the caption in two lines — the one being said in
 * white and the next in gray — and the "interrupt". Outside the call it shows only
 * the notice of a call that dropped.
 */
export function VoiceCallPanel({ control }: { control: HostedVoiceCallControlState }) {
  const { t } = useTranslation()
  const { call } = control
  const errorText = call.error === "reply" ? t("voice.call.replyError") : call.error

  // The panel belongs to the conversation that owns the call. The others go on with the normal
  // composer; the floating card and the blocked button lead to it.
  if (!control.isCallSession) return null

  if (!call.active) {
    if (!errorText) return null
    return (
      <Truncate>
          <span role="status" title={errorText} className="max-w-56 truncate text-xs text-destructive">
          {t("voice.call.failed")} {errorText}
        </span>
      </Truncate>
    )
  }

  const { phase } = call
  const caption = phase === "speaking" ? call.caption : null
  const text = phase === "listening" ? call.partial : phase === "thinking" ? call.heard : call.saying
  const placeholder =
    phase === "listening"
      ? call.muted
        ? t("overlay.muted")
        : call.hearing
          ? t("voice.call.hearing")
          : t("voice.call.listening")
      : phase === "thinking"
        ? t("voice.call.thinking")
        : t("voice.call.speaking")
  // Realtime call only: the chat stopped on an approval card or a question, and the call can't take it.
  const attention = call.attention ? t("voice.call.needsAttention") : null

  return (
    // Opaque background: it covers the field text while the call is open. It takes the whole row
    // minus the mute button (size-7 + the 2px gap) that sits at its right, so it stays inside the field.
    <div aria-live="polite" className="flex min-h-7 w-[calc(100cqw-1.25rem-1.875rem)] items-center gap-2 rounded-md bg-background px-1.5">
      <span
        className={cn(
          "flex shrink-0 items-center",
          phase === "speaking" && !call.waiting ? "text-primary" : "text-muted-foreground",
        )}
      >
        {phase === "listening" && !call.muted ? (
          <DictationWave levels={call.levels} className="w-20 bg-transparent px-0" />
        ) : (
          <span aria-hidden className="voice-gen-bars">
            <span />
            <span />
            <span />
          </span>
        )}
      </span>
      {/* Error in the middle of the call (the agent did not answer): it appears in place of the
          preview until the person speaks again, and the call keeps listening. */}
      {attention ? (
        <span role="status" className="line-clamp-2 min-w-0 flex-1 text-xs leading-snug text-amber-500">
          {attention}
        </span>
      ) : errorText && !text ? (
        <span role="status" className="line-clamp-2 min-w-0 flex-1 text-xs leading-snug text-destructive">
          {errorText}
        </span>
      ) : caption ? (
        <CallCaption lines={caption.lines} current={caption.current} progress={caption.progress} />
      ) : (
        // Outside the speech (listening/thinking) the preview grows anchored at the BOTTOM: the
        // new text stays in view and the old one goes up and disappears at the top.
        <div
          title={text || placeholder}
          className={cn(
            "flex max-h-[2.75em] min-w-0 flex-1 flex-col justify-end overflow-hidden text-xs leading-snug",
            text.length > 110 && "[mask-image:linear-gradient(to_bottom,transparent,black_45%)]",
          )}
        >
          <span
            className={
              !text
                ? "text-muted-foreground"
                : phase === "thinking" || call.waiting
                  ? "text-muted-foreground italic"
                  : "text-foreground"
            }
          >
            {text || placeholder}
          </span>
        </div>
      )}
      {call.debugLine && (
        <span title="orbit.voice.debug" className="max-w-40 shrink-0 truncate font-mono text-[10px] text-muted-foreground/60">
          {call.debugLine}
        </span>
      )}
      {phase !== "listening" && (
        <button
          type="button"
          onClick={call.interrupt}
          aria-label={t("voice.call.interrupt")}
          className="flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Hand className="size-3.5" />
          {t("voice.call.interruptShort")}
        </button>
      )}
    </div>
  )
}
