import { useCallback, useMemo, type ComponentProps } from "react"
import { useTranslation } from "react-i18next"
import type { PermissionMode } from "@shared/chat"
import { parseRemoteSessionId, remoteSessionId } from "@shared/peers"
import { CompactionSuggestionCard } from "@/src/components/compaction-suggestion-card"
import { OrchestrationPlanCard } from "@/src/components/orchestration-plan-card"
import type { ChatMessages } from "@/src/components/chat-messages"
import type { PlanReviewActions } from "@/src/components/plan-review-card"
import { peersApi } from "@/src/lib/ipc"
import { isRemoteRunning, usePeersStore } from "@/src/stores/peers-store"
import { useRemoteSyncStore } from "@/src/stores/remote-sync-store"
import type { SessionInfo } from "@shared/chat"

type MessagesProps = ComponentProps<typeof ChatMessages>

/**
 * The remote chat as the props of the app's `ChatMessages`.
 *
 * Everything the list draws — date separators, summary cards, the scroll button, the
 * earlier-messages window, the user's bubble with copy/reply, the busy and fallback
 * labels — is the local conversation's own; this hook only says where the data comes
 * from (peers-store) and who answers the buttons (the machine that runs the agent).
 *
 * Revert and approvals are asked of that machine (the revert action works on the namespaced
 * id through use-remote-session-actions).
 */
export function useRemoteMessagesSource(sessionId: string, mode: "chat" | "code"): MessagesProps {
  const { t } = useTranslation()
  const target = parseRemoteSessionId(sessionId)
  const messages = usePeersStore((s) => s.messages[sessionId])
  const loading = usePeersStore((s) => !!s.loading[sessionId])
  const status = usePeersStore((s) => s.statuses[sessionId])
  const planReview = usePeersStore((s) => s.planReviews[sessionId])
  const plan = usePeersStore((s) => s.orchestration[sessionId])
  const exhausted = usePeersStore((s) => !!s.historyExhausted[sessionId])
  const send = usePeersStore((s) => s.send)
  const loadOlder = usePeersStore((s) => s.loadOlder)
  const dismissPlanReview = usePeersStore((s) => s.dismissPlanReview)
  const fallback = usePeersStore((s) => s.fallback[sessionId])
  const suggestion = usePeersStore((s) => s.compactionSuggestion[sessionId])
  const dismissCompactionSuggestion = usePeersStore((s) => s.dismissCompactionSuggestion)
  const openSession = usePeersStore((s) => s.openSession)
  const parentModel = useRemoteSyncStore((s) => (target ? s.byPeer[target.peerId]?.models[target.sessionId] : undefined))

  const ask = useCallback(
    (payload: { type: string; [key: string]: unknown }) => {
      if (target) void peersApi.request(target.peerId, { ...payload, sessionId: target.sessionId }).catch(() => {})
    },
    [target?.peerId, target?.sessionId], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const planActions = useMemo<PlanReviewActions>(
    () => ({
      accept: (permissionMode: PermissionMode, orchestrate) =>
        ask({ type: "plan:review-accept", messageId: planReview?.messageId, permissionMode, orchestrate }),
      reject: () => ask({ type: "plan:review-reject" }),
      review: (feedback) =>
        ask({ type: "plan:review-revise", messageId: planReview?.messageId, permissionMode: planReview?.permissionMode ?? "ask", feedback }),
      dismiss: () => dismissPlanReview(sessionId),
    }),
    [ask, planReview?.messageId, planReview?.permissionMode, dismissPlanReview, sessionId],
  )

  // The messages that opened a plan card: the user's navigation marks them like at home.
  const planIds = useMemo(() => {
    const ids = new Set<string>()
    if (planReview && (planReview.status === "proposed" || planReview.status === "implementing") && planReview.messageId) {
      ids.add(planReview.messageId)
    }
    return ids
  }, [planReview])

  // The offer to continue in a new chat is only valid for the summary count it was made for.
  const summaryCount = useMemo(() => (messages ?? []).reduce((total, m) => (m.summary ? total + 1 : total), 0), [messages])
  const showCompaction = !!suggestion && !suggestion.dismissed && suggestion.summaries === summaryCount

  const compactionActions = useMemo(
    () => ({
      compact: async () => {
        if (target) await peersApi.request(target.peerId, { type: "session:compact", sessionId: target.sessionId })
      },
      continueInNewChat: async () => {
        if (!target) return false
        const child = await peersApi.request<SessionInfo | null>(target.peerId, { type: "session:continue", sessionId: target.sessionId })
        if (!child?.id) return false
        // The new chat keeps the model of the one it continues, like the local offer does.
        if (parentModel) void peersApi.request(target.peerId, { type: "models:select", ...parentModel, sessionId: child.id }).catch(() => {})
        openSession(remoteSessionId(target.peerId, child.id))
        return true
      },
      dismiss: () => dismissCompactionSuggestion(sessionId),
    }),
    [target?.peerId, target?.sessionId, parentModel, openSession, dismissCompactionSuggestion, sessionId], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const footer =
    plan || showCompaction ? (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-2 px-1">
        {plan ? (
          <OrchestrationPlanCard
            sessionId={sessionId}
            plan={plan}
            actions={{
              approve: (planId, taskIds) => ask({ type: "orchestration:approve", planId, taskIds }),
              reject: () => ask({ type: "orchestration:reject" }),
            }}
          />
        ) : null}
        {showCompaction && suggestion ? (
          <CompactionSuggestionCard sessionId={sessionId} summaries={suggestion.summaries} actions={compactionActions} />
        ) : null}
      </div>
    ) : null

  return {
    messages: messages ?? [],
    historyPending: loading && !messages,
    isBusy: isRemoteRunning(status),
    busyLabel:
      status === "fallback" && fallback
        ? t(fallback.retry ? "chat.retryingStatus" : "chat.fallbackStatus", { current: fallback.current, total: fallback.total })
        : undefined,
    mode,
    sessionId,
    // A retry re-sends the text as a new turn there: the other machine does not take `retryOf`.
    sendMessage: async (_mode, text) => {
      await send(sessionId, text)
    },
    planIds,
    planReview,
    planActions,
    plan,
    footer,
    olderRemote: exhausted || !messages?.length ? undefined : { onLoad: () => void loadOlder(sessionId) },
  }
}
