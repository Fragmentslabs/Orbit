import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { AudioLines, Check, Copy, HeadphoneOff, Headphones, Keyboard, ShieldAlert, Volume2, VolumeX, X } from "lucide-react"
import { OVERLAY_DEFAULTS, type OverlayContext, type OverlaySettings } from "@shared/overlay"
import { ImageGroupView } from "@/src/components/ai/image"
import { MessageResponse } from "@/src/components/ai/message"
import { OrbitUiHostContext } from "@/src/components/ai/generative-ui"
import { Persona, type PersonaState } from "@/src/components/ai/persona"
import { AskCard } from "@/src/components/ask-card"
import { CompactInput } from "@/src/components/compact-input"
import { AskCardBatch } from "@/src/components/ask-card-batch"
import { DictationWave } from "@/src/components/dictation-wave"
import { OVERLAY_LINK_SAFETY } from "@/src/components/overlay/overlay-link-prompt"
import { OverlayModelChip, OverlayModelList } from "@/src/components/overlay/overlay-model-picker"
import { CallCaption, useVoiceCallControl } from "@/src/components/voice-call"
import { voiceCallApi } from "@/src/lib/voice-call-ipc"
import type { CallTurnConfig } from "@/electron/lib/voice-call/protocol"
import { assistantView } from "@/src/lib/overlay-answer"
import { overlayThreadIsFresh, planOverlayCleanup } from "@/src/lib/overlay-session"
import { chatApi, overlayApi } from "@/src/lib/ipc"
import { routeThroughRouter } from "@/src/lib/overlay-router"
import { sessionReasoningFor } from "@/src/stores/session-reasoning"
import { readVisionModel, useProviderStore } from "@/src/stores/provider-store"
import { useSessionStore, type PendingAskUI } from "@/src/stores/session-store"
import { evaluateExpression, type MathResult } from "@/electron/lib/overlay/quick/math"
import { classifySelection, clampChipText, suggestChips, type ChipId } from "@/electron/lib/overlay/quick/classify"
import { cn } from "@/lib/utils"
import { Truncate } from "@/components/ui/truncated-text"

/**
 * The overlay panel (⇧⌘space), at the bottom of the screen.
 *
 * It is a "viewfinder" over a real session: the same engine, the same
 * history, the same model — only in a narrow strip, with the persona in
 * place of the icon and short answers. The session is fixed (the last one of the overlay)
 * so that "and now translate this" has something to point at; it appears in the sidebar
 * like any other conversation.
 *
 * Two modes, the same owner of the state (the existing call mode):
 *  - text: focused field, typed question, streaming answer;
 *  - call: live dictation and spoken answer — the answer arrives written and
 *    spoken at the same time, as in the input panel of the main window.
 */

const SESSION_KEY = "orbit-overlay-session"
const NO_ASKS: PendingAskUI[] = []

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

export function OverlayApp() {
  const { t, i18n } = useTranslation()
  const mathLocale = i18n.language.startsWith("pt") ? "pt-BR" : "en"
  const [context, setContext] = useState<OverlayContext | null>(null)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [look, setLook] = useState<OverlaySettings>(OVERLAY_DEFAULTS)
  const [text, setText] = useState("")
  const [notice, setNotice] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [pickingModel, setPickingModel] = useState(false)
  /** Instant of the question: the previous answer leaves the screen as soon as one asks. */
  const [askedAt, setAskedAt] = useState(0)
  /** Local answer to a typed/spoken expression: shown with no chat turn. */
  const [quickAnswer, setQuickAnswer] = useState<MathResult | null>(null)
  /** One-line result of a command the local router ran (open an app, change the volume): no chat turn. */
  const [routerLine, setRouterLine] = useState<{ text: string; ok: boolean } | null>(null)
  /** Focus was in an editable text field of the app behind the panel when it opened. */
  const [inTextInput, setInTextInput] = useState(false)
  /** Pointer over the panel / field being edited: either holds the open card instead of the bar. */
  const [pointerInside, setPointerInside] = useState(false)
  const [inputFocused, setInputFocused] = useState(false)
  const [collapsed, setCollapsed] = useState(false)

  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const initRef = useRef<Promise<void> | null>(null)
  const autoStarted = useRef<number | null>(null)

  /**
   * Card height for the window to follow. The window is transparent and the card
   * has rounded corners: if it becomes SMALLER than it, the top is cut and the
   * top corners become a straight line. That is why the measurement is reported also on
   * every OPENING — the ResizeObserver only speaks when the size changes, and reopening
   * the panel in the same state left the window at the floor.
   */
  const collapsedRef = useRef(false)
  const reportHeight = useCallback(() => {
    const node = panelRef.current
    if (!node) return
    // +16 is the gap of the wrapper (p-2): 8 on top and 8 at the bottom. The window needs
    // all of it, otherwise the card touches the edges and loses the rounding.
    void overlayApi.resize(Math.ceil(node.getBoundingClientRect().height) + 16, collapsedRef.current)
  }, [])

  const overlayModel = useAppSettingsModel()
  const selectedModel = useProviderStore((s) => s.selectedModel)
  const model = overlayModel ?? selectedModel

  // Fixed overlay session: created on the first opening, not at boot (otherwise
  // every app opening would leave an orphan "Shortcut" conversation in the sidebar).
  const ensureSession = useCallback(async (): Promise<string | null> => {
    // The store comes up on the FIRST opening, not in the pre-warm: the window is
    // created at boot and loading all the sessions there would be work paid by
    // whoever may never use the shortcut.
    initRef.current ??= Promise.all([
      useSessionStore.getState().initialize(),
      // Catalog along: without it the panel does not know whether the model always thinks
      // (`reasoningAlwaysOn`) nor the name of the models it shows.
      useProviderStore.getState().initialize(),
    ]).then(() => undefined)
    await initRef.current
    const state = useSessionStore.getState()
    const stored = localStorage.getItem(SESSION_KEY)
    const found = stored ? state.sessions.find((session) => session.id === stored) : undefined
    // The thread goes on only while it is fresh: a long pause opens a new conversation, so an old screen
    // or an old subject does not follow every question from then on (and turns do not keep growing).
    const existing = found && overlayThreadIsFresh(found.updatedAt, Date.now()) ? found : undefined
    if (existing) {
      // Conversation history: without this the reopening of the panel would show only the
      // new turn, and the "and now translate this" would lose the thread.
      await state.ensureMessages(existing.id)
      return existing.id
    }
    const created = await state.createSession("chat", {
      title: `${t("overlay.sessionTitle")} · ${new Date().toLocaleString(undefined, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`,
      setActive: false,
      overlay: true,
    })
    await state.ensureMessages(created.id)
    localStorage.setItem(SESSION_KEY, created.id)
    // The new thread replaces the stale ones: they do not pile up in the sidebar.
    try {
      const running = new Set(await chatApi.running().catch(() => [] as string[]))
      const stale = planOverlayCleanup(useSessionStore.getState().sessions, Date.now(), running, created.id)
      if (stale.length > 0) await useSessionStore.getState().deleteSessions(stale)
    } catch (err) {
      console.error("[overlay] cleanup failed:", err)
    }
    return created.id
  }, [t])
  const ensureSessionRef = useRef(ensureSession)
  ensureSessionRef.current = ensureSession

  useEffect(() => {
    // Tells the main process that the page already listens to `overlay:open` (see markOverlayReady).
    overlayApi.ready()
  }, [])

  /**
   * What a turn of the panel carries besides the text: the overlay flags, the panel's own modes
   * (web, memory, computer) and the vision/thinking choices. Shared by the typed/classic turns
   * and by the realtime call, whose turns are started by the main process and would otherwise
   * carry only `voiceCall` (the agent then says web search and computer use are off).
   */
  const turnConfig = useCallback(
    (spoken: boolean): CallTurnConfig => {
      if (!sessionId || !model) return {}
      // Vision and thinking read from storage NOW: they may have changed in
      // Preferences after this window was born (the panel is pre-warmed at
      // boot and lives the whole session).
      const vision = look.vision ? readVisionModel() : null
      // Level of the overlay chat: its choice, otherwise the model's. Read from
      // storage now — this window is pre-warmed at boot.
      const reasoningPref = sessionReasoningFor(sessionId, model.providerId, model.modelId)
      const catalogModel = useProviderStore.getState().catalog[model.providerId]?.models[model.modelId]
      return {
        // `overlay` turns on the screen/selection tools and the short answer prompt;
        // `voiceCall` only in spoken mode (the answer is going to be read aloud);
        // `computer` lets Computer Use count when it is active in
        // Preferences — without this key the gate in app-settings.ts does not even create the
        // cu_* tools.
        options: {
          overlay: true,
          // Autonomy of the panel (Preferences → Overlay). Without it the engine falls back to
          // "ask" and every action stops at a permission card.
          permissionMode: look.permission,
          computer: look.modes.computer,
          voiceCall: spoken || undefined,
          // Modes of the panel (Preferences → Overlay): its own, never the chats'.
          research: look.modes.web,
          browser: look.modes.web,
          brain: look.modes.memory,
          brainContext: look.modes.memory,
          // Thinking level of the overlay chat (or the model's, in
          // Preferences) — the same per-chat map the chat input uses.
          reasoning: {
            enabled: (reasoningPref?.enabled ?? false) || !!catalogModel?.reasoningAlwaysOn,
            variantId: reasoningPref?.variantId,
          },
        },
        // Vision mode on (default): the screen goes to the vision model, which
        // returns text — it works with any main model. Turned off, the
        // image only goes to the model if it can see; without either of the two the
        // `see_screen` refuses and the agent says it cannot look.
        visionModel: vision ?? undefined,
        // Realtime calls run in the main process: this tells them to ask the local router first.
        router: look.router || undefined,
        // Same for pure arithmetic: a spoken sum is answered locally, without the model.
        quickMath: look.quick.math || undefined,
      }
    },
    [sessionId, model, look.vision, look.modes, look.permission, look.router, look.quick.math],
  )
  const turnConfigRef = useRef(turnConfig)
  turnConfigRef.current = turnConfig
  const callTurn = useCallback(() => turnConfigRef.current(true), [])

  /** Line spoken locally in the classic call (the realtime call gets its line from main). */
  const speakLocalRef = useRef<(text: string) => void>(() => {})

  const submit = useCallback(
    (raw: string, spoken: boolean, isolated = false): boolean => {
      const body = raw.trim()
      if (!body) return false
      if (!sessionId) {
        setNotice(t("overlay.preparing"))
        return false
      }
      if (!model) {
        setNotice(t("overlay.noModel"))
        return false
      }
      // Pure arithmetic is answered here, instantly: no model, no chat turn.
      if (look.quick.math) {
        const local = evaluateExpression(body, { locale: mathLocale })
        if (local) {
          setNotice(null)
          setCopied(false)
          setAskedAt(Date.now())
          setQuickAnswer(local)
          setText("")
          // Spoken in a call: says the result and gives the turn back to listening.
          if (spoken) speakLocalRef.current(t("overlay.mathSpoken", { result: local.formatted }))
          return true
        }
      }
      setQuickAnswer(null)
      setRouterLine(null)
      setNotice(null)
      setCopied(false)
      setAskedAt(Date.now())
      const turn = turnConfig(spoken)
      const toChat = () =>
        void chatApi.send({
          sessionId,
          text: body,
          providerId: model.providerId,
          modelId: model.modelId,
          mode: "chat",
          // A chip is self-contained: the model gets only its short prompt, not the thread.
          options: isolated ? { ...turn.options, isolated: true } : (turn.options ?? {}),
          visionModel: turn.visionModel,
        })
      // Simple commands ("open Figma", "volume down") run in the main process with no model turn. Chips
      // are canned prompts and skip it. Anything the router leaves alone — or any failure to ask it —
      // goes to the chat exactly as before.
      if (look.router && !isolated) {
        setText("")
        void routeThroughRouter(
          body,
          toChat,
          (line) => {
            setRouterLine(line)
            // A local command inside a call is spoken like an answer, then the call listens again.
            if (spoken) speakLocalRef.current(line.text)
          },
          overlayApi,
        )
        return true
      }
      toChat()
      return true
    },
    [sessionId, model, turnConfig, t, look.quick.math, look.router, mathLocale],
  )
  const submitRef = useRef(submit)
  submitRef.current = submit

  const control = useVoiceCallControl({
    sessionId: sessionId ?? undefined,
    submit: (said) => submitRef.current(said, true),
    model,
    turn: callTurn,
  })
  const controlRef = useRef(control)
  controlRef.current = control
  speakLocalRef.current = (text: string) => control.call.speakLocal(text)
  // Panel modes changed during the call: the next utterance carries them (see CALL_CHANNELS.turn).
  const callLive = control.call.active && control.call.engine === "realtime"
  useEffect(() => {
    if (callLive) voiceCallApi.updateTurn(turnConfig(true))
  }, [callLive, turnConfig])

  const messages = useSessionStore((s) => (sessionId ? s.messages[sessionId] : undefined))
  const status = useSessionStore((s) => (sessionId ? s.status[sessionId] : undefined))
  const busy = status === "submitted" || status === "streaming" || status === "fallback" || status === "cancelling"
  // Approval/question requests of THIS conversation: without this, the shortcut agent
  // asked permission to act in an app and the request only existed in a notification —
  // the task stayed stopped and, in call mode, the voice in silence.
  const asks = useSessionStore((s) => (sessionId ? s.pendingAsks[sessionId] ?? NO_ASKS : NO_ASKS))
  // Permission is the most common and the simplest: it stays at the top, in one line. The rest
  // (questions, sub-chats, batches) goes on in the full card.
  const permissionAsks = useMemo(() => asks.filter((ask) => ask.kind === "permission" && !ask.batchId), [asks])
  const otherAsks = useMemo(() => asks.filter((ask) => !(ask.kind === "permission" && !ask.batchId)), [asks])
  const view = useMemo(() => assistantView(messages, askedAt, busy), [messages, askedAt, busy])
  const answer = view.final
  const selectedText = context?.selection ?? null
  /** Selected arithmetic ("2 + 3"): the result is computed locally, as soon as the selection arrives. */
  const selectionMath = useMemo(
    () => (look.quick.math && selectedText ? evaluateExpression(selectedText, { locale: mathLocale }) : null),
    [look.quick.math, selectedText, mathLocale],
  )
  /** Pictures among the text: drawn in order, as the history shows them. */
  const sectioned = view.blocks.some((block) => block.kind === "images")
  /** Session for the inline Markdown components (orbit-ui) to talk to it. */
  const uiHost = useMemo(() => ({ sessionId: sessionId ?? undefined }), [sessionId])

  // The main process sends the context on opening (selection already read, mode and preferences).
  useEffect(() => {
    const offOpen = overlayApi.onOpen((next) => {
      setContext(next)
      setLook(next.settings)
      setText("")
      setNotice(null)
      setCopied(false)
      setQuickAnswer(null)
      setRouterLine(null)
      setInTextInput(false)
      setPointerInside(false)
      setInputFocused(false)
      // With the collapsed bar on, the bar is what opens; the card opens when there is something to show.
      setCollapsed(next.settings.collapsible)
      // Opening clean: the answer from the previous use does not reappear on screen. The thread of the
      // conversation goes on in the history (the "and now translate this" still points
      // to what was said before), but the panel is born empty.
      setAskedAt(Date.now())
      autoStarted.current = null
      // Reports the height on the next frame: the main process re-anchors the window without knowing
      // the card size, and without this a reopening in the same state kept the
      // window at the floor — cutting the top and the top corners.
      requestAnimationFrame(reportHeight)
      void ensureSessionRef
        .current()
        .catch(() => null)
        .then(setSessionId)
    })
    const offEvent = overlayApi.onEvent((event) => {
      if (event.type === "hangup") controlRef.current.call.hangUp()
      else if (event.type === "settings") setLook(event.settings)
      else if (event.type === "selection") {
        // Read a few instants after opening (the window does not wait for the
        // `osascript`): it enters the context without erasing what is already there.
        setContext((current) =>
          current ? { ...current, selection: event.text, selectionApp: event.app } : current,
        )
        setInTextInput(event.inTextInput === true)
      }
    })
    return () => {
      offOpen()
      offEvent()
    }
  }, [reportHeight])

  // Opened in call mode: it starts listening as soon as the session exists. Once
  // per opening — turning the call off cannot turn it back on right after.
  useEffect(() => {
    if (!context?.call || !sessionId || autoStarted.current === context.at) return
    if (!control.ready) {
      setNotice(t("overlay.callUnavailable"))
      return
    }
    autoStarted.current = context.at
    control.start()
  }, [context, sessionId, control, t])

  // Text mode: the field is born with the focus (it is what the person came to do).
  useEffect(() => {
    if (!context || context.call) return
    const handle = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(handle)
  }, [context])

  // The field leaves the screen during a call: it no longer holds the card open.
  useEffect(() => {
    if (control.call.active) setInputFocused(false)
  }, [control.call.active])

  // Esc closes it in any mode; the panel is not a work window.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        void overlayApi.close()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  // The window follows the content (the bottom edge stays anchored in the main process).
  useEffect(() => {
    const node = panelRef.current
    if (!node) return
    const observer = new ResizeObserver(() => reportHeight())
    observer.observe(node)
    return () => observer.disconnect()
  }, [reportHeight])

  const userLanguage = i18n.language.startsWith("pt") ? "pt" : "en"
  const chips = useMemo(() => {
    if (!look.quick.chips) return []
    const kind = selectedText && !selectionMath ? classifySelection(selectedText, { userLanguage }) : null
    if (selectedText && selectionMath) return []
    return suggestChips(kind, { inTextInput, length: selectedText?.length ?? 0 })
  }, [look.quick.chips, selectedText, selectionMath, userLanguage, inTextInput])

  const runChip = useCallback(
    (id: ChipId) => {
      const body = selectedText
        ? t(`overlay.chipPrompt.${id}`, { text: clampChipText(selectedText), interpolation: { escapeValue: false } })
        : t("overlay.chipPrompt.improveField")
      setQuickAnswer(null)
      // A chip picked while the call is listening is answered in writing: the call steps aside.
      if (controlRef.current.call.active) controlRef.current.call.hangUp()
      submitRef.current(body, false, true)
    },
    [selectedText, t],
  )

  const copy = useCallback(() => {
    const payload = answer || quickAnswer?.formatted || selectionMath?.formatted
    if (!payload) return
    void overlayApi.copy(payload).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    })
  }, [answer, quickAnswer, selectionMath])

  const startCall = useCallback(() => {
    if (!control.ready) {
      setNotice(t("overlay.callUnavailable"))
      return
    }
    setNotice(null)
    setText("")
    control.start()
  }, [control, t])

  const call = control.call
  const personaState: PersonaState = call.active
    ? call.phase === "listening"
      ? "listening"
      : call.phase === "thinking"
        ? "thinking"
        : "speaking"
    : busy
      ? "thinking"
      : "idle"

  const selection = context?.selection ?? null
  const live = call.active && call.phase === "listening"
  const heard = call.active && call.phase !== "listening" ? call.heard : ""
  const errorText = call.error === "reply" ? t("voice.call.replyError") : call.error
  const opacity = Math.round(Math.min(1, Math.max(0.5, look.opacity)) * 100)
  /**
   * The body is born CLOSED: the shortcut opens only the field. It opens when there is something
   * to show — the answer arriving, a warning or an error. The selection alone opens
   * nothing (it appears as the field placeholder and as context of the turn).
   */
  // While a call only listens, the chips are on offer just as in text mode: picking one ends the call.
  const callQuiet = !call.active || call.phase === "listening"
  const showChips = chips.length > 0 && !quickAnswer && !routerLine && !answer && !busy && callQuiet
  const showBody = Boolean(showChips || quickAnswer || routerLine || selectionMath || answer || sectioned || (!busy && view.images.length > 0) || view.progress || errorText || notice || busy)
  /** Something to read or answer: while it is on screen the card cannot fold back to the bar. */
  const somethingToShow = Boolean(showBody || busy || asks.length > 0 || pickingModel || (call.active && call.phase !== "listening"))
  const wantCollapsed = look.collapsible && !somethingToShow && !text && !pointerInside && !inputFocused
  useEffect(() => {
    // Off, or something to show: the card opens (or stays open). With nothing pending, it folds into
    // the bar after a short grace (no flicker as the pointer crosses the edge).
    if (!look.collapsible || somethingToShow) {
      setCollapsed(false)
      return
    }
    if (!wantCollapsed) return
    const timer = setTimeout(() => setCollapsed(true), 700)
    return () => clearTimeout(timer)
  }, [look.collapsible, somethingToShow, wantCollapsed])
  collapsedRef.current = collapsed
  // The window follows the shape (width and height), including when only the mode changes.
  useEffect(() => {
    requestAnimationFrame(reportHeight)
  }, [collapsed, reportHeight])

  const drag = usePanelDrag()
  // Clicking the bar (no drag) opens the card and puts the cursor in the field.
  const barDrag = usePanelDrag(() => {
    setCollapsed(false)
    requestAnimationFrame(() => {
      if (!controlRef.current.call.active) inputRef.current?.focus()
    })
  })

  return (
    <div
      className="flex h-full w-full items-end justify-start p-2"
      onPointerEnter={() => {
        setPointerInside(true)
        // Hovering the bar opens the card; with nothing typed or shown it folds back on leaving.
        if (look.collapsible) setCollapsed(false)
      }}
      onPointerLeave={() => setPointerInside(false)}
    >
      <div
        ref={panelRef}
        className={cn(
          "overflow-hidden border border-border/70 shadow-[0_4px_12px_-6px_rgba(0,0,0,0.8)] transition-[border-radius] duration-150",
          collapsed ? "w-fit rounded-full p-1.5" : "w-full rounded-[18px]",
        )}
        style={{ backgroundColor: `color-mix(in oklab, var(--card) ${opacity}%, transparent)` }}
      >
        {collapsed ? (
          <div {...barDrag} className="flex size-9 cursor-grab touch-none items-center justify-center" aria-label={t("overlay.bar")} title={t("overlay.bar")} role="button">
            <Persona state={personaState} className="size-9" />
          </div>
        ) : (
          <>
        {permissionAsks.map((ask) => (
          <OverlayPermission key={ask.requestId} ask={ask} />
        ))}
        {/* Header: persona + question OR live listening */}
        <div className="flex items-center gap-2.5 px-3 py-2.5">
          <div
            {...(look.collapsible ? drag : {})}
            className={cn("flex size-9 shrink-0 items-center justify-center", look.collapsible && "cursor-grab touch-none")}
            title={look.collapsible ? t("overlay.drag") : undefined}
          >
            <Persona state={personaState} className="size-9" />
          </div>

          <div className="min-w-0 flex-1">
            {call.active ? (
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={cn(
                    "flex shrink-0 items-center",
                    call.phase === "speaking" && !call.waiting ? "text-primary" : "text-muted-foreground",
                  )}
                >
                  {live && !call.muted ? (
                    <DictationWave levels={call.levels} className="w-14 bg-transparent px-0" />
                  ) : (
                    <span aria-hidden className="voice-gen-bars">
                      <span />
                      <span />
                      <span />
                    </span>
                  )}
                </span>
                {/* Same as the call in the composer: the text grows anchored at the BOTTOM, so what is
                    being said stays in view and the older lines roll up and fade out at the top. */}
                {/* While the agent speaks the caption goes the other way round: it starts on the first
                    sentence and the lines go up as the voice advances (same as the composer's call). */}
                {call.phase === "speaking" && call.caption ? (
                  <CallCaption lines={call.caption.lines} current={call.caption.current} progress={call.caption.progress} className="text-[13px]" />
                ) : (() => {
                  const shown = live
                    ? call.muted
                      ? t("overlay.muted")
                      : call.partial || t("overlay.listening")
                    : heard || t(call.phase === "thinking" ? "overlay.thinking" : "overlay.speaking")
                  const body = live ? call.partial : heard
                  return (
                    <div
                      title={shown}
                      className={cn(
                        "flex max-h-[2.75em] min-w-0 flex-1 flex-col justify-end overflow-hidden text-[13px] leading-snug",
                        body.length > 60 && "[mask-image:linear-gradient(to_bottom,transparent,black_45%)]",
                      )}
                    >
                      <span className={live && call.partial ? "text-foreground" : "text-muted-foreground"}>{shown}</span>
                    </div>
                  )
                })()}
              </div>
            ) : (
              <CompactInput
                ref={inputRef}
                value={text}
                onChange={setText}
                onSubmit={(value) => submit(value, false)}
                onFocusChange={setInputFocused}
                placeholder={selection ? t("overlay.placeholderSelection") : t("overlay.placeholder")}
              />
            )}
          </div>

          <OverlayModelChip open={pickingModel} onToggle={() => setPickingModel((open) => !open)} />
          {call.active ? (
            // Going back to typing without closing the panel: it turns off the listening and gives the
            // focus to the field. Without this, whoever opens it speaking would stay stuck in call
            // mode until closing and reopening (and the shortcut reopens speaking).
              <>
              <button
                type="button"
                onClick={() => call.setMuted(!call.muted)}
                aria-label={call.muted ? t("overlay.unmute") : t("overlay.mute")}
                aria-pressed={call.muted}
                title={call.muted ? t("overlay.unmute") : t("overlay.mute")}
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full transition-colors",
                  call.muted
                    ? "bg-destructive/15 text-destructive hover:bg-destructive/25"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {call.muted ? <HeadphoneOff className="size-4" /> : <Headphones className="size-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  call.hangUp()
                  requestAnimationFrame(() => inputRef.current?.focus())
                }}

                aria-label={t("overlay.type")}
                className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Keyboard className="size-4" />
              </button>
              </>
          ) : (
              <button
                type="button"
                onClick={startCall}

                aria-label={t("overlay.speak")}
                className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <AudioLines className="size-4" />
              </button>
          )}
            <button
              type="button"
              onClick={() => void overlayApi.close()}

              aria-label={t("overlay.close")}
              className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-4" />
            </button>
        </div>

        {pickingModel && <OverlayModelList onDone={() => setPickingModel(false)} />}

        {otherAsks.length > 0 && sessionId && (
          <div className="flex flex-col gap-2 border-t border-border/70 px-3 py-2.5">
            {otherAsks
              .filter((ask) => !ask.batchId)
              .map((ask) => (
                <AskCard key={ask.requestId} ask={ask} sessionId={sessionId} />
              ))}
            {[...new Set(otherAsks.map((ask) => ask.batchId).filter(Boolean))].map((batchId) => (
              <AskCardBatch key={batchId} items={otherAsks.filter((ask) => ask.batchId === batchId)} />
            ))}
          </div>
        )}

        <div
          className={cn(
            "grid transition-[grid-template-rows] duration-200 ease-out",
            showBody ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
          )}
        >
          <div className="min-h-0 overflow-hidden">
            <div
              className={cn(
                "border-t border-border/70 px-3.5 py-2.5 transition-opacity duration-200",
                showBody ? "opacity-100" : "opacity-0",
              )}
            >
              {/* Local result of an expression (typed, spoken or selected): no model involved. */}
              {(quickAnswer || (selectionMath && !answer)) && (
                <div className="mb-1.5 flex items-baseline gap-2" title={t("overlay.mathOf")}>
                  <span className="min-w-0 truncate text-[12px] text-muted-foreground">
                    {(quickAnswer ?? selectionMath)!.expression} =
                  </span>
                  <span className="select-text text-[18px] font-medium tabular-nums text-foreground">
                    {(quickAnswer ?? selectionMath)!.formatted}
                  </span>
                  <button
                    type="button"
                    onClick={copy}
                    className="ml-auto flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                    {copied ? t("overlay.copied") : t("overlay.copy")}
                  </button>
                </div>
              )}

              {/* Where the text came from: without a label, "translate this" has no subject. */}
              {selection && !answer && (
                <p className="mb-1.5 line-clamp-1 text-[11px] text-muted-foreground">
                  <span className="text-muted-foreground/70">
                    {context?.selectionApp
                      ? t("overlay.selectedIn", { app: context.selectionApp })
                      : t("overlay.selected")}
                  </span>{" "}
                  “{truncate(selection, 90)}”
                </p>
              )}

              {showChips && (
                <div className="mb-1 flex flex-wrap gap-1.5" role="group" aria-label={t("overlay.chips.label")}>
                  {chips.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => runChip(id)}
                      className="h-6 rounded-full border border-border/70 px-2.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      {t(`overlay.chips.${id}`)}
                    </button>
                  ))}
                </div>
              )}

              {errorText && <p className="text-[12px] text-destructive">{errorText}</p>}
              {notice && !answer && <p className="text-[12px] text-muted-foreground">{notice}</p>}
              {routerLine && !answer && (
                <p className={cn("flex items-center gap-1.5 text-[13px]", routerLine.ok ? "text-foreground" : "text-muted-foreground")}>
                  {routerLine.ok ? <Check className="size-3.5 shrink-0" /> : <ShieldAlert className="size-3.5 shrink-0" />}
                  <span className="min-w-0 truncate">{routerLine.text}</span>
                </p>
              )}

              {!sectioned && !busy && view.images.length > 0 && (
                // Pictures the agent showed: the same grid/lightbox as in the chat. They wait for the
                // end of the turn, so the panel does not open on photos before there is anything said.
                <div className="max-h-[220px] overflow-y-auto">
                  <ImageGroupView parts={view.images} compact />
                </div>
              )}

              {(answer || sectioned) && (
                <>
                  <div
                    className={cn(
                      // Real Markdown: the panel showed the RAW text, with
                      // `**` and `#` in view. It is the same renderer as the answer
                      // in the conversation — so list, table and code come out the same.
                      "select-text overflow-y-auto text-[13px] leading-[1.55] text-foreground",
                      // Spoken, the answer is short; if it goes past that, it scrolls. With
                      // pictures in between there is more to see, so it gets more room.
                      sectioned ? (call.active ? "max-h-[240px]" : "max-h-[380px]") : call.active ? "max-h-[132px]" : "max-h-[320px]",
                    )}
                  >
                    {/* The host carries the session of this conversation: an orbit-ui block
                        (buttons, table) keeps working here. */}
                    <OrbitUiHostContext.Provider value={uiHost}>
                      {sectioned ? (
                        // Same order as the history: each section with its own pictures.
                        view.blocks.map((block) =>
                          block.kind === "images" ? (
                            <ImageGroupView key={block.id} parts={block.parts} compact />
                          ) : (
                            <MessageResponse key={block.id} linkSafety={OVERLAY_LINK_SAFETY}>
                              {block.text}
                            </MessageResponse>
                          ),
                        )
                      ) : (
                        <MessageResponse linkSafety={OVERLAY_LINK_SAFETY}>{answer}</MessageResponse>
                      )}
                    </OrbitUiHostContext.Provider>
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={copy}
                      className="flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                      {copied ? t("overlay.copied") : t("overlay.copy")}
                    </button>
                  </div>
                  {call.active && call.remainder && !busy && (
                    // The voice read only part of the answer: the rest is marked here and can be heard on demand.
                    <div className="mt-2 flex items-center gap-2 rounded-lg border border-border/60 bg-muted/40 px-2.5 py-1.5">
                      <VolumeX className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 text-[11px] leading-tight text-muted-foreground">
                        {t("overlay.restOnScreen")}
                      </span>
                      <button
                        type="button"
                        onClick={() => call.speakRemainder()}
                        className="flex shrink-0 items-center gap-1 rounded-full border border-border/70 px-2 py-0.5 text-[11px] text-foreground transition-colors hover:bg-muted"
                      >
                        <Volume2 className="size-3" />
                        {t("overlay.readRest")}
                      </button>
                    </div>
                  )}
                </>
              )}

              {!answer && busy && (
                // Working: what it narrates along the way, in gray — it is not the answer.
                <p className="line-clamp-3 select-text whitespace-pre-wrap text-[12px] leading-[1.5] text-muted-foreground">
                  {view.progress || t("overlay.thinking")}
                </p>
              )}
            </div>
          </div>
        </div>
          </>
        )}
      </div>
    </div>
  )
}

/**
 * Pointer drag of the window: the window is frameless and not natively movable, so the
 * deltas go to the main process, which clamps them to the work area and remembers where
 * the bar was dropped. A click without movement is left alone.
 */
function usePanelDrag(onActivate?: () => void) {
  const start = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  return {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      start.current = { x: event.screenX, y: event.screenY, moved: false }
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      const origin = start.current
      if (!origin) return
      const dx = event.screenX - origin.x
      const dy = event.screenY - origin.y
      if (!origin.moved) {
        // A few pixels of slack so a click is not a drag.
        if (Math.hypot(dx, dy) < 4) return
        origin.moved = true
        overlayApi.dragStart()
      }
      overlayApi.dragMove(dx, dy)
    },
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => {
      const origin = start.current
      start.current = null
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      if (origin?.moved) overlayApi.dragEnd()
      else if (origin) onActivate?.()
    },
  }
}

/** Model chosen in Preferences → Overlay (null = the conversation model). */
function useAppSettingsModel() {
  const [model, setModel] = useState<OverlaySettings["model"]>(null)
  useEffect(() => {
    void overlayApi.settings().then((settings) => {
      setModel(settings.model)
      // The opacity/persona the main process already sends in the context on opening; here only the
      // model, which changes with the panel closed.
    })
    const off = overlayApi.onEvent((event) => {
      if (event.type === "settings") setModel(event.settings.model)
    })
    return off
  }, [])
  return model
}

/**
 * Permission request in the shortcut panel: one line at the top, with the title of the
 * request and Allow (the X denies). The panel is narrow and whoever is talking to
 * it wants to move on — the full detail (always in this chat, always) stays in the
 * conversation card in the main window.
 */
function OverlayPermission({ ask }: { ask: PendingAskUI }) {
  const { t } = useTranslation()
  const [sent, setSent] = useState(false)
  const reply = (value: "allow" | "deny") => {
    setSent(true)
    void chatApi.askReply(ask.requestId, value)
  }
  const critical = ask.claim?.critical === true
  return (
    <div className="flex items-center gap-2 border-b border-border/70 py-1.5 pl-3 pr-1.5">
      <ShieldAlert className={cn("size-3.5 shrink-0", critical ? "text-destructive" : "text-primary")} aria-hidden />
      <Truncate text={ask.claim?.title ?? t("overlay.permissionFallback")}>
        <span className="min-w-0 flex-1 truncate text-[12px] text-foreground" >
          {ask.claim?.title ?? t("overlay.permissionFallback")}
        </span>
      </Truncate>
        <button
          type="button"
          disabled={sent}
          onClick={() => reply("deny")}
          aria-label={t("permissions.deny")}

          className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
        >
          <X className="size-3.5" />
        </button>
      <button
        type="button"
        disabled={sent}
        onClick={() => reply("allow")}
        className="h-6 shrink-0 rounded-full bg-primary px-2.5 text-[11px] font-medium text-primary-foreground transition-colors hover:bg-primary/85 disabled:opacity-50"
      >
        {t("overlay.allow")}
      </button>
    </div>
  )
}
