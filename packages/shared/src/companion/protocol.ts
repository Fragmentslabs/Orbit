/** The two unions of the companion protocol: every request a client may send and every event the desktop may push. */

import type { CallAudioOutEvent, CallAudioRequest, CallEndedEvent, CallFlushEvent, CallHangupRequest, CallInterruptRequest, CallPingRequest, CallPlaybackRequest, CallPongEvent, CallStartRequest, CallUiEvent } from './call'
import type { LiveEventMessage } from '../live'
import type { ListAgentsRequest, RemoveAgentRequest, SaveAgentRequest } from './agents'
import type { GetAnalyticsRequest, SummarizeAnalyticsRequest } from './analytics'
import type { ChatEventMessage, MemoryEventMessage, NewMessageNotification, PendingAskNotification, PipelineEventMessage, RoutineEventMessage, StatusUpdate } from './events'
import type { ArchiveFolderRequest, CreateFolderRequest, DeleteFolderRequest, FolderCreateRemoteRequest, FolderGitInfoRequest, FolderInitStatusRequest, ListDirsRequest, ListFoldersRequest, OrganizeSidebarRequest, PinFolderRequest, RenameFolderRequest } from './folders'
import type { FragmentsCallRequest, FragmentsChangedEvent, FragmentsGrantRequest, FragmentsListRequest, FragmentsPermissionAskEvent, FragmentsPinRequest, FragmentsRemoveRequest } from './fragments'
import type { CheckoutBranchRequest, CreateBranchRequest, GitCommitDiffRequest, GitCommitRequest, GitDiffRequest, GitInfoRequest, GitInitRequest, GitLogRequest, GitPullRequest, GitPushRequest, GitStatusRequest, ListBranchesRequest, WorktreeCreateRequest, WorktreeListRequest, WorktreeRemoveRequest } from './git'
import type { ApiResponse, AuthErrorResponse, AuthOkResponse, AuthRequest } from './handshake'
import type { CreateMemoryRequest, DeleteMemoryRequest, GetMemoryDocRequest, LinkMemoriesRequest, ListMemoriesRequest, PromoteMemoryRequest, UpdateMemoryRequest } from './memory'
import type { CreatePipelineProjectRequest, CreatePipelineRequest, CreatePipelineTaskRequest, DeletePipelineRequest, DeletePipelineTaskRequest, ListPipelineRequest, PausePipelineTaskRequest, PipelineArchiveCompletedRequest, PipelineCommitIntegrationRequest, PipelineCreatePlannedRequest, PipelineDeleteDeliveryRequest, PipelineDeliveriesRequest, PipelineDestinationsRequest, PipelineHasGitRequest, PipelineIntegrationRequest, PipelineMergeRequest, PipelinePlanTasksRequest, PipelineRemoveTaskImageRequest, PipelineReopenTaskRequest, PipelineRetryIntegrationRequest, PipelineTaskDiffRequest, ResumePipelineTaskRequest, SavePipelineTemplateRequest, StartPipelineTaskRequest, TogglePipelineQueueRequest, UpdatePipelineProjectRequest, UpdatePipelineRequest, UpdatePipelineTaskRequest } from './pipeline'
import type { AcceptPlanReviewRequest, ApproveOrchestrationRequest, ReadPlanFileRequest, RejectOrchestrationRequest, RejectPlanReviewRequest, ResumeOrchestrationRequest, RevisePlanReviewRequest } from './plan'
import type { ChatRoutineRequest, CreateRoutineRequest, DeleteRoutineRequest, GenerateRoutineRequest, ListRoutinesRequest, PruneRoutinesRequest, RunRoutineRequest, UpdateRoutineRequest } from './routines'
import type { AbortRequest, ApproveAskRequest, ArchiveSessionRequest, CreateSessionRequest, DeleteSessionRequest, ForkSessionRequest, GetMessagesRequest, GetRunningSessionsRequest, GetSessionStateRequest, GetUnreadSessionsRequest, MarkSessionReadRequest, CompactSessionRequest, ContinueSessionRequest, UnreadChangeEvent, GetStatusRequest, ListSessionsRequest, MoveSessionToFolderRequest, PinSessionRequest, RenameSessionRequest, RevertSessionRequest, RevertUncertainSessionRequest, SearchSessionsRequest, SendMessageRequest, SetSessionDirectoryRequest, UnrevertSessionRequest } from './sessions'
import type { AppPreferencesChangeEvent, GetAppPreferencesRequest, GetCatalogRequest, GetMessageQueueRequest, GetModelsRequest, GetSyncSnapshotRequest, MessageQueueChangeEvent, MessageQueueOpRequest, ProvidersSnapshotRequest, ReasoningPrefsChangeEvent, RotationChangeEvent, SelectModelRequest, SelectReasoningRequest, SelectRotationRequest, SelectSessionModeRequest, SelectSessionPrefsRequest, SelectSessionToolsRequest, SessionModeChangeEvent, SessionModelChangeEvent, SessionPrefsChangeEvent, SessionToolsChangeEvent, SetAppPreferencesRequest, SetRotationsRequest, SetWorkerConfigRequest, WorkerConfigChangeEvent } from './settings'
import type { SourcesChangedEvent } from './sources'

export type CompanionRequest =
  | AuthRequest
  | ListSessionsRequest
  | SearchSessionsRequest
  | GetMessagesRequest
  | GetSessionStateRequest
  | GetRunningSessionsRequest
  | GetUnreadSessionsRequest
  | CompactSessionRequest
  | ContinueSessionRequest
  | MarkSessionReadRequest
  | GetAppPreferencesRequest
  | SetAppPreferencesRequest
  | SendMessageRequest
  | CreateSessionRequest
  | ListAgentsRequest
  | SaveAgentRequest
  | RemoveAgentRequest
  | AbortRequest
  | ApproveAskRequest
  | GetModelsRequest
  | SelectModelRequest
  | SelectSessionModeRequest
  | SelectSessionToolsRequest
  | SelectReasoningRequest
  | SelectSessionPrefsRequest
  | SelectRotationRequest
  | SetRotationsRequest
  | SetWorkerConfigRequest
  | GetCatalogRequest
  | GetSyncSnapshotRequest
  | GetAnalyticsRequest
  | SummarizeAnalyticsRequest
  | GetStatusRequest
  | RenameSessionRequest
  | PinSessionRequest
  | ArchiveSessionRequest
  | DeleteSessionRequest
  | ForkSessionRequest
  | MoveSessionToFolderRequest
  | ListFoldersRequest
  | CreateFolderRequest
  | RenameFolderRequest
  | PinFolderRequest
  | ArchiveFolderRequest
  | DeleteFolderRequest
  | OrganizeSidebarRequest
  | ListBranchesRequest
  | CheckoutBranchRequest
  | GitStatusRequest
  | GitDiffRequest
  | CreateBranchRequest
  | GitLogRequest
  | GitCommitDiffRequest
  | GitInfoRequest
  | GitCommitRequest
  | GitInitRequest
  | GitPullRequest
  | GitPushRequest
  | CallStartRequest
  | CallAudioRequest
  | CallInterruptRequest
  | CallHangupRequest
  | CallPlaybackRequest
  | CallPingRequest
  | FragmentsListRequest
  | FragmentsCallRequest
  | FragmentsPinRequest
  | FragmentsRemoveRequest
  | FragmentsGrantRequest
  | WorktreeListRequest
  | WorktreeCreateRequest
  | WorktreeRemoveRequest
  | SetSessionDirectoryRequest
  | ListDirsRequest
  | FolderInitStatusRequest
  | FolderGitInfoRequest
  | FolderCreateRemoteRequest
  | ListMemoriesRequest
  | UpdateMemoryRequest
  | DeleteMemoryRequest
  | PromoteMemoryRequest
  | GetMemoryDocRequest
  | ProvidersSnapshotRequest
  | CreateMemoryRequest
  | LinkMemoriesRequest
  | ListRoutinesRequest
  | CreateRoutineRequest
  | UpdateRoutineRequest
  | DeleteRoutineRequest
  | RunRoutineRequest
  | ChatRoutineRequest
  | PruneRoutinesRequest
  | GenerateRoutineRequest
  | ListPipelineRequest
  | CreatePipelineRequest
  | UpdatePipelineRequest
  | DeletePipelineRequest
  | CreatePipelineProjectRequest
  | UpdatePipelineProjectRequest
  | CreatePipelineTaskRequest
  | UpdatePipelineTaskRequest
  | DeletePipelineTaskRequest
  | StartPipelineTaskRequest
  | PausePipelineTaskRequest
  | ResumePipelineTaskRequest
  | TogglePipelineQueueRequest
  | SavePipelineTemplateRequest
  | PipelineHasGitRequest
  | PipelineDeliveriesRequest
  | PipelineIntegrationRequest
  | PipelineDestinationsRequest
  | PipelineMergeRequest
  | PipelineCommitIntegrationRequest
  | PipelineRetryIntegrationRequest
  | PipelineArchiveCompletedRequest
  | PipelineDeleteDeliveryRequest
  | PipelineReopenTaskRequest
  | PipelineTaskDiffRequest
  | PipelineRemoveTaskImageRequest
  | PipelinePlanTasksRequest
  | PipelineCreatePlannedRequest
  | RevertSessionRequest
  | UnrevertSessionRequest
  | RevertUncertainSessionRequest
  | ReadPlanFileRequest
  | AcceptPlanReviewRequest
  | RejectPlanReviewRequest
  | RevisePlanReviewRequest
  | ApproveOrchestrationRequest
  | RejectOrchestrationRequest
  | ResumeOrchestrationRequest
  | GetMessageQueueRequest
  | MessageQueueOpRequest

export type CompanionEvent =
  | LiveEventMessage
  | AuthOkResponse
  | AuthErrorResponse
  | ApiResponse
  | ChatEventMessage
  | RoutineEventMessage
  | MemoryEventMessage
  | PipelineEventMessage
  | PendingAskNotification
  | NewMessageNotification
  | SessionModelChangeEvent
  | SessionModeChangeEvent
  | SessionToolsChangeEvent
  | ReasoningPrefsChangeEvent
  | SessionPrefsChangeEvent
  | RotationChangeEvent
  | SourcesChangedEvent
  | FragmentsChangedEvent
  | FragmentsPermissionAskEvent
  | CallAudioOutEvent
  | CallFlushEvent
  | CallUiEvent
  | CallEndedEvent
  | CallPongEvent
  | WorkerConfigChangeEvent
  | AppPreferencesChangeEvent
  | MessageQueueChangeEvent
  | UnreadChangeEvent
  | StatusUpdate
