import { PendingAttachmentSync } from "@/src/components/pending-attachment-sync"
import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { DraftInputBridge } from "@/src/components/draft-input-bridge"
import { Network, PlusIcon, RefreshCw } from "lucide-react"
import type { ChatMessage, FilePart, SendMessageOptions } from "@shared/chat"
import type { RemoteSendExtras } from "@shared/peers"
import { DropdownMenu, DropdownMenuContent, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import {
  PromptInput,
  PromptInputProvider,
  PromptInputActionAddAttachments,
  PromptInputAttachment,
  PromptInputAttachments,
  PromptInputBody,
  PromptInputFooter,
  PromptInputTextarea,
  PromptInputTools,
} from "@/src/components/ai/prompt-input"
import { DelegationMenuItems } from "@/src/components/delegation-menu"
import { OrchestrationConfigDialog, type DelegationConfigKind } from "@/src/components/orchestration-config-dialog"
import { VisionConfigDialog } from "@/src/components/vision-config-dialog"
import { DictationButton } from "@/src/components/dictation-button"
import { LoopConfigDialog } from "@/src/components/loop-config-dialog"
import { QuickSettingsMenuView } from "@/src/components/quick-settings-menu"
import { ReferencePalette } from "@/src/components/reference-palette"
import { useComposerLayout } from "@/src/hooks/use-composer-layout"
import { remoteInvoker } from "@/src/lib/workspace-backend"
import { useLoopConfigStore } from "@/src/stores/loop-config-store"
import { usePanelStore } from "@/src/stores/panel-store"
import { ContextMeterView } from "@/src/components/context-meter"
import { ModeMenuItems } from "@/src/components/mode-menu-items"
import { ModeToggle } from "@/src/components/mode-toggle"
import { ModelPicker } from "@/src/components/model-picker"
import { ToolsPopoverView } from "@/src/components/tools-popover"
import { PermissionModePicker } from "@/src/components/permission-mode-picker"
import { QueueView } from "@/src/components/queue-indicator"
import { ReasoningPicker } from "@/src/components/reasoning-picker"
import { ReplyBar } from "@/src/components/reply-bar"
import { SendButtonGroup } from "@/src/components/send-button-group"
import { SlashPalette } from "@/src/components/slash-palette"
import { useRemoteComposer } from "@/src/hooks/use-remote-composer"
import { useSkillsStore } from "@/src/stores/skills-store"
import { remoteIdOf } from "@/src/hooks/use-remote-session-actions"
import { peersApi } from "@/src/lib/ipc"
import { remoteSessionId } from "@shared/peers"
import type { SessionInfo } from "@shared/chat"
import { buildRemoteSend, attachmentsFit, MAX_REMOTE_ATTACHMENT_CHARS, type ComposerKind } from "@/src/lib/remote-composer-state"
import { toFileParts } from "@/src/lib/message-utils"
import { resolveSlashAction } from "@/src/lib/slash-actions"
import { useSlashActionCommands } from "@/src/lib/slash-commands"
import { withReplyPrefix } from "@/src/stores/message-reply"
import { useAppearanceStore } from "@/src/stores/appearance-store"
import { isRemoteRunning, usePeersStore } from "@/src/stores/peers-store"
import { remoteModeToggles, remoteSlashCommands } from "./remote-composer-commands"

const NO_MESSAGES: ChatMessage[] = []

/** A message ready to go: the text and everything the phone's `messages:send` carries. */
export interface RemoteSubmit {
  text: string
  extras: RemoteSendExtras
  /** Hands the choices made on a new-chat screen to the chat just created over there. */
  commitDraft: (remoteSessionId: string) => Promise<void>
}

/**
 * The composer of a chat on another desktop: the same pieces as the local one (prompt box,
 * attachments, "/" palette, model / thinking / permission pickers, queue, context meter, the
 * send/queue/stop group) fed by that machine's mirrors instead of this one's stores — see
 * use-remote-composer. A peer paired for sending only (no `control`) gets the plain box: its
 * model, modes and queue are not this machine's to change.
 *
 * Not here because they only exist on this computer: voice calls (the call engine is bound to a
 * local chat). The orchestra, subagents and vision settings open the same modals as at home, marked
 * with the machine they edit.
 * Dictation is local (the microphone is here); the "@" palette reads that machine's folders over
 * the peers connection.
 */
export function RemoteComposer({ peerId, sessionId, directory, kind, canControl, placeholder, note, sending, onSubmit }: {
  peerId: string
  /** Namespaced id of the open chat; none = the new-chat screen. */
  sessionId?: string
  /** The chat's working folder on that machine: where the `@` palette looks for files. */
  directory?: string
  kind: ComposerKind
  canControl: boolean
  placeholder: string
  note: string
  sending: boolean
  onSubmit: (message: RemoteSubmit) => Promise<void>
}) {
  const { t } = useTranslation()
  const rawId = sessionId ? remoteIdOf(sessionId) : undefined
  const remote = useRemoteComposer(peerId, rawId, kind, canControl)
  const { state, sync, info, thinking } = remote
  const status = usePeersStore((s) => (sessionId ? s.statuses[sessionId] : undefined))
  const messages = usePeersStore((s) => (sessionId ? s.messages[sessionId] : undefined))
  const live = usePeersStore((s) => (sessionId ? s.liveContext[sessionId] : undefined))
  const abort = usePeersStore((s) => s.abort)
  const modesInRow = useAppearanceStore((s) => s.modesInRow)
  const modeLabelStyle = useAppearanceStore((s) => s.modeLabelStyle)
  const actionCommands = useSlashActionCommands(kind)
  const mcpServers = useSkillsStore((s) => s.mcpServers)
  // The chat is looked at from this computer (the environment is not that machine): the skills store
  // holds THIS machine's servers, which mean nothing in that chat — the control stays off.
  const peeking = usePeersStore((s) => s.env !== peerId)
  // The servers of the machine on screen (the store follows the environment selector).
  useEffect(() => {
    if (canControl && !peeking) void useSkillsStore.getState().refreshServers().catch(() => {})
  }, [canControl, peerId, peeking])
  const [error, setError] = useState<string | null>(null)
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [loopConfigOpen, setLoopConfigOpen] = useState(false)
  // The settings modals of that machine's delegation and vision modes (the same ones as at home, marked as remote).
  const [configKind, setConfigKind] = useState<DelegationConfigKind | null>(null)
  const [visionConfigOpen, setVisionConfigOpen] = useState(false)
  const peerName = usePeersStore((s) => s.snapshot?.peers.find((p) => p.peerId === peerId)?.name ?? "")
  const composerRef = useRef<HTMLDivElement>(null)
  const { band, permissionVisible } = useComposerLayout(composerRef)
  const loopMax = useLoopConfigStore((s) => s.config.maxIterations)
  const openChatTab = usePanelStore((s) => s.openChatTab)
  const send = usePeersStore((s) => s.send)
  const invoke = useMemo(() => (rawId ? remoteInvoker({ peerId, sessionId: rawId }) : undefined), [peerId, rawId])
  const busy = isRemoteRunning(status)
  const replyKey = sessionId ?? `draft:${peerId}`

  const visionModel = remote.sync.workerConfig.visionModel
  const toggles = useMemo(
    () =>
      remoteModeToggles(kind, state.modes, remote.setMode, t).map((m) => {
        if (m.key === "vision") {
          // Like at home: the first activation with no vision model opens its settings, and the gear reopens them.
          return {
            ...m,
            onChange: (v: boolean) => (v && !visionModel ? setVisionConfigOpen(true) : remote.setMode("vision", v)),
            onConfig: () => {
              setAddMenuOpen(false)
              setVisionConfigOpen(true)
            },
          }
        }
        if (m.key === "subagents") return { ...m, onConfig: () => setConfigKind("subagents") }
        return m
      }),
    [kind, state.modes, remote.setMode, t, visionModel],
  )
  const commands = useMemo(
    () => remoteSlashCommands({ kind, active: state.modes, permission: state.permission, setMode: remote.setMode, setPermission: remote.setPermission, actions: actionCommands, t }),
    [kind, state.modes, state.permission, remote.setMode, remote.setPermission, actionCommands, t],
  )

  const compose = (raw: string) => withReplyPrefix(replyKey, resolveSlashAction(raw, kind)?.prompt ?? raw)

  const submit = async (rawText: string, files: FilePart[]) => {
    const text = rawText.trim()
    if (!text && files.length === 0) return
    if (!attachmentsFit(files)) {
      setError(t("peers.remote.attachmentsTooBig"))
      return
    }
    setError(null)
    const full = compose(text)
    // The chat is running over there: the message waits in THAT machine's queue, which sends it when it is free.
    if (busy && canControl) return remote.enqueue({ text: full, files })
    if (busy) return
    await onSubmit({
      text: full,
      extras: canControl ? buildRemoteSend(state, sync, { files, loopMaxIterations: loopMax }) : {},
      commitDraft: remote.commitDraft,
    })
  }

  const queueFiles = (files?: { url?: string; mediaType?: string; filename?: string }[]) => toFileParts(files ?? [])
  const options: SendMessageOptions = buildRemoteSend(state, sync, {}).options ?? {}
  const code = kind === "code"
  const orchestra = code && state.orchestra === true
  const loop = code && state.loop === true
  // The menu lists the delegation modes itself (with the orchestra and the loop next to them).
  const menuToggles = toggles.filter((m) => m.key !== "subagents")

  return (
    <PromptInputProvider>
      <ReferencePalette directory={rawId ? directory : undefined} servers={state.tools} invoke={invoke} fileReferences={canControl && !peeking} className="mx-auto w-full max-w-2xl">
      {/* The new-chat screen has no session yet: its draft is the shared "draft" (a piece template from the panel). */}
      <DraftInputBridge sessionId={sessionId} />
      <PendingAttachmentSync sessionId={sessionId} />
      <SlashPalette commands={canControl ? commands : []} className="mx-auto w-full max-w-2xl">
        <div ref={composerRef} className="mx-auto w-full max-w-2xl pb-4 @container">
          {canControl && sessionId ? (
            <QueueView
              items={remote.queue}
              paused={status === "error"}
              onRemove={remote.queueOps.remove}
              onMoveToFront={remote.queueOps.moveToFront}
              onSendNow={remote.queueOps.sendNow}
            />
          ) : null}
          <PromptInput
            multiple={canControl}
            maxFileSize={Math.floor(MAX_REMOTE_ATTACHMENT_CHARS * 0.7)}
            onError={() => setError(t("peers.remote.attachmentsTooBig"))}
            onSubmit={(message) => submit(message.text ?? "", canControl ? toFileParts(message.files ?? []) : [])}
            className="relative rounded-xl border-2 border-sidebar-border [&>div]:!rounded-[calc(var(--radius-xl)-2px)] [&>div]:!border-none [&>div]:!bg-transparent"
          >
            <PromptInputAttachments className="!px-3 !py-1.5" leading={<ReplyBar replyKey={replyKey} />}>
              {(attachment) => <PromptInputAttachment data={attachment} />}
            </PromptInputAttachments>
            <PromptInputBody>
              <div className="relative w-full">
                {/* The microphone is anchored to the first line of the text, like at home. */}
                <div className="absolute right-2 top-2 z-10 flex items-center gap-0.5">
                  <DictationButton sessionId={sessionId} />
                </div>
                <PromptInputTextarea placeholder={placeholder} className="px-3 pr-10 text-base md:text-base" />
              </div>
            </PromptInputBody>
            <PromptInputFooter>
              <div className="flex items-center gap-1">
                {canControl ? (
                  <DropdownMenu open={addMenuOpen} onOpenChange={setAddMenuOpen}>
                    <DropdownMenuTrigger className="flex size-7 items-center justify-center rounded-md hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground">
                      <PlusIcon className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="min-w-56 p-1.5">
                      <ModeMenuItems items={menuToggles} />
                      {code ? (
                        <>
                          <DropdownMenuSeparator />
                          <DelegationMenuItems
                            subagents={!!state.modes.subagents}
                            orchestra={orchestra}
                            loop={loop}
                            onSubagentsChange={(v) => {
                              remote.setMode("subagents", v)
                              if (v) remote.setOrchestra(false)
                            }}
                            onOrchestraChange={remote.setOrchestra}
                            onOpenConfig={(k) => {
                              setAddMenuOpen(false)
                              setConfigKind(k)
                            }}
                            onLoopChange={remote.setLoop}
                            onOpenLoopConfig={() => {
                              setAddMenuOpen(false)
                              setLoopConfigOpen(true)
                            }}
                            mode={kind}
                          />
                        </>
                      ) : null}
                      <DropdownMenuSeparator />
                      <PromptInputActionAddAttachments label={t("input.attachFiles")} />
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <span className="truncate px-1 text-[11px] text-muted-foreground">{note}</span>
                )}
                {/* Where the local code composer keeps it: right after the "+". */}
                {canControl && kind === "code" && permissionVisible ? (
                  <PermissionModePicker value={state.permission} onValueChange={remote.setPermission} />
                ) : null}
              </div>
              <div className="flex items-center gap-1">
                {canControl && band !== "narrow" && info?.variants && info.variants.length > 0 ? (
                  <ReasoningPicker
                    compact={band === "medium"}
                    variants={info.variants}
                    enabled={thinking.enabled}
                    canDisable={thinking.canDisable}
                    selected={thinking.variantId}
                    onSelect={(id) => remote.setThinking({ enabled: id != null, variantId: id ?? undefined })}
                  />
                ) : null}
                {canControl && band !== "narrow" ? (
                  <ModelPicker
                    value={state.model}
                    onValueChange={(m) => m && remote.selectModel(m)}
                    rotationSource={{ rotations: remote.rotations, selectedId: remote.rotationId, onSelect: remote.selectRotation }}
                  />
                ) : null}
                {/* No room left: one button carries thinking, the model and (when the row has no
                    room for it) the autonomy, glued to the left of Send — as at home. */}
                {canControl && band === "narrow" ? (
                  <QuickSettingsMenuView
                    permission={code && !permissionVisible ? { value: state.permission, onChange: remote.setPermission } : undefined}
                    variants={info?.variants ?? []}
                    canDisable={thinking.canDisable}
                    thinking={{ enabled: thinking.enabled, variantId: thinking.variantId }}
                    onThinking={remote.setThinking}
                    modelName={info?.name}
                    picker={(open, onOpenChange) => (
                      <ModelPicker
                        hideTrigger
                        open={open}
                        onOpenChange={onOpenChange}
                        value={state.model}
                        onValueChange={(m) => m && remote.selectModel(m)}
                        rotationSource={{ rotations: remote.rotations, selectedId: remote.rotationId, onSelect: remote.selectRotation }}
                      />
                    )}
                  />
                ) : null}
                <SendButtonGroup
                  busy={busy}
                  cancelling={status === "cancelling"}
                  disabled={sending}
                  onStop={() => sessionId && void abort(sessionId)}
                  onQueue={(text, files) => remote.enqueue({ text: compose(text), files: queueFiles(files) }, options)}
                  onStopAndSend={(text, files) => {
                    if (sessionId) void abort(sessionId)
                    remote.enqueue({ text: compose(text), files: queueFiles(files) }, options, true)
                  }}
                  onSchedule={(text, timestamp, files) =>
                    remote.enqueue({ text: compose(text), files: queueFiles(files), scheduledAt: timestamp }, options)
                  }
                  onSendToSidePanel={
                    canControl
                      ? async (text, files) => {
                          // A new chat on that machine, in the same folder, answered beside this one.
                          const created = await peersApi.request<SessionInfo>(peerId, {
                            type: "sessions:create",
                            mode: kind,
                          })
                          if (!created?.id) return
                          if (directory) await peersApi.request(peerId, { type: "sessions:set-directory", sessionId: created.id, directory }).catch(() => {})
                          const id = remoteSessionId(peerId, created.id)
                          usePeersStore.setState((s) => ({ messages: { ...s.messages, [id]: s.messages[id] ?? [] } }))
                          await send(id, compose(text), buildRemoteSend(state, sync, { files: toFileParts(files ?? []), directory, loopMaxIterations: loopMax }))
                          openChatTab(id, created.title)
                        }
                      : undefined
                  }
                />
              </div>
            </PromptInputFooter>
          </PromptInput>
          {error ? <p className="mt-1 text-xs text-destructive">{error}</p> : null}
          {canControl ? (
            <PromptInputTools>
              <div className="mt-2 flex flex-wrap items-center gap-1">
                {toggles
                  .filter((m) => modesInRow.includes(m.key) || (m.key === "search" && modesInRow.includes("browser")))
                  .map((m) => (
                    <ModeToggle
                      key={m.key}
                      icon={m.icon}
                      label={m.label}
                      description={m.description}
                      active={m.active}
                      onToggle={() => m.onChange(!m.active)}
                      onConfig={m.onConfig}
                      iconOnly={modeLabelStyle === "icon"}
                    />
                  ))}
                {code && modesInRow.includes("orchestra") ? (
                  <ModeToggle
                    icon={Network}
                    label={t("codeInput.modes.orchestra.label")}
                    description={t("codeInput.modes.orchestra.description")}
                    active={orchestra}
                    onToggle={() => remote.setOrchestra(!orchestra)}
                    onConfig={() => setConfigKind("orchestra")}
                    iconOnly={modeLabelStyle === "icon"}
                  />
                ) : null}
                {code && modesInRow.includes("loop") ? (
                  <ModeToggle
                    icon={RefreshCw}
                    label={t("codeInput.modes.loop.label")}
                    description={orchestra ? t("delegation.loopOffInOrchestra") : t("codeInput.modes.loop.description")}
                    active={loop && !orchestra}
                    disabled={orchestra}
                    onToggle={() => remote.setLoop(!loop)}
                    onConfig={() => setLoopConfigOpen(true)}
                    iconOnly={modeLabelStyle === "icon"}
                  />
                ) : null}
              </div>
              <div className="ml-auto mt-2 flex items-center gap-0.5">
                {peeking ? null : <ToolsPopoverView servers={mcpServers} selection={state.tools ?? null} onChange={remote.setTools} iconOnly={modeLabelStyle === "icon"} />}
                <ContextMeterView messages={messages ?? NO_MESSAGES} live={live} limit={info?.limit?.context} turnRunning={busy}
                  onCompact={rawId ? () => void peersApi.request(peerId, { type: "session:compact", sessionId: rawId }).catch(() => {}) : undefined}
                />
              </div>
            </PromptInputTools>
          ) : null}
          <LoopConfigDialog open={loopConfigOpen} onOpenChange={setLoopConfigOpen} />
          {canControl ? (
            <>
              <OrchestrationConfigDialog kind={configKind} onOpenChange={(open) => !open && setConfigKind(null)} remote={{ peerId, peerName }} />
              <VisionConfigDialog
                open={visionConfigOpen}
                onOpenChange={setVisionConfigOpen}
                remote={{ peerId, peerName, onActivate: (active) => remote.setMode("vision", active) }}
              />
            </>
          ) : null}
        </div>
      </SlashPalette>
      </ReferencePalette>
    </PromptInputProvider>
  )
}
