/** Plan review and orchestration approvals. */

import type { PermissionMode } from '../chat'

export interface ReadPlanFileRequest {
  type: 'plan:read-file'
  sessionId: string
}

export interface AcceptPlanReviewRequest {
  type: 'plan:review-accept'
  sessionId: string
  messageId: string
  permissionMode: PermissionMode
  providerId?: string
  modelId?: string
  orchestrate?: boolean
}

export interface RejectPlanReviewRequest {
  type: 'plan:review-reject'
  sessionId: string
}

export interface RevisePlanReviewRequest {
  type: 'plan:review-revise'
  sessionId: string
  messageId: string
  feedback: string
  permissionMode: PermissionMode
  providerId?: string
  modelId?: string
}

export interface ApproveOrchestrationRequest {
  type: 'orchestration:approve'
  sessionId: string
  planId: string
  taskIds?: string[]
}

export interface RejectOrchestrationRequest {
  type: 'orchestration:reject'
  sessionId: string
}

/** "Continue" on a plan that stopped halfway (the app closed, or the run was cut). */
export interface ResumeOrchestrationRequest {
  type: 'orchestration:resume'
  sessionId: string
  providerId?: string
  modelId?: string
}
