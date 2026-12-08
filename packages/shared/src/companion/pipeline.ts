/** The pipeline: boards, projects, tasks, deliveries, integration and merge. */

import type { NewPipelineInput, NewTaskInput, PhaseTemplate, Pipeline, PlannedTask, Project, Task } from '../pipeline'

/** Full snapshot so the app can open the pipeline screen in one shot. */
export interface ListPipelineRequest {
  type: 'pipeline:list'
}

export interface CreatePipelineRequest {
  type: 'pipeline:create'
  input: NewPipelineInput
}

export interface UpdatePipelineRequest {
  type: 'pipeline:update'
  id: string
  patch: Partial<Pipeline>
}

export interface DeletePipelineRequest {
  type: 'pipeline:delete'
  id: string
}

/** Creates a project (owner of the folders) — the "new pipeline" flow creates both. */
export interface CreatePipelineProjectRequest {
  type: 'pipeline:create-project'
  name: string
  folders: string[]
}

export interface UpdatePipelineProjectRequest {
  type: 'pipeline:update-project'
  id: string
  patch: Partial<Pick<Project, 'name' | 'folders'>>
}

export interface CreatePipelineTaskRequest {
  type: 'pipeline:create-task'
  input: NewTaskInput
}

export interface UpdatePipelineTaskRequest {
  type: 'pipeline:update-task'
  pipelineId: string
  taskId: string
  patch: Partial<Pick<Task, 'title' | 'description' | 'dependsOn' | 'notes'>>
}

export interface DeletePipelineTaskRequest {
  type: 'pipeline:delete-task'
  pipelineId: string
  taskId: string
}

/** Starts the task at the given phase — `phase > 0` = manual start by drag (D8). */
export interface StartPipelineTaskRequest {
  type: 'pipeline:start-task'
  pipelineId: string
  taskId: string
  phase?: number
}

export interface PausePipelineTaskRequest {
  type: 'pipeline:pause-task'
  pipelineId: string
  taskId: string
}

export interface ResumePipelineTaskRequest {
  type: 'pipeline:resume-task'
  pipelineId: string
  taskId: string
}

export interface TogglePipelineQueueRequest {
  type: 'pipeline:toggle-queue'
  pipelineId: string
  enabled: boolean
}

/** "Save as default" of the phase editor — writes/overwrites the template. */
export interface SavePipelineTemplateRequest {
  type: 'pipeline:save-template'
  template: PhaseTemplate
}

// Integration branch, Merge button, history and planner (mirror of the desktop IPC).

export interface PipelineHasGitRequest {
  type: 'pipeline:has-git'
  folder: string
}

export interface PipelineDeliveriesRequest {
  type: 'pipeline:deliveries'
  pipelineId: string
}

export interface PipelineIntegrationRequest {
  type: 'pipeline:integration'
  pipelineId: string
}

export interface PipelineDestinationsRequest {
  type: 'pipeline:destinations'
  pipelineId: string
}

export interface PipelineMergeRequest {
  type: 'pipeline:merge'
  pipelineId: string
  destination?: string
}

export interface PipelineCommitIntegrationRequest {
  type: 'pipeline:commit-integration'
  pipelineId: string
}

export interface PipelineRetryIntegrationRequest {
  type: 'pipeline:retry-integration'
  pipelineId: string
  taskId: string
}

export interface PipelineArchiveCompletedRequest {
  type: 'pipeline:archive-completed'
  pipelineId: string
}

export interface PipelineDeleteDeliveryRequest {
  type: 'pipeline:delete-delivery'
  pipelineId: string
  deliveryId: string
}

export interface PipelineReopenTaskRequest {
  type: 'pipeline:reopen-task'
  pipelineId: string
  taskId: string
}

export interface PipelineTaskDiffRequest {
  type: 'pipeline:task-diff'
  pipelineId: string
  taskId: string
}

export interface PipelineRemoveTaskImageRequest {
  type: 'pipeline:remove-task-image'
  pipelineId: string
  taskId: string
  url: string
}

/** Asks the pipeline model to split a request into tasks (nothing is created yet). */
export interface PipelinePlanTasksRequest {
  type: 'pipeline:plan-tasks'
  pipelineId: string
  request: string
}

export interface PipelineCreatePlannedRequest {
  type: 'pipeline:create-planned'
  pipelineId: string
  tasks: PlannedTask[]
}
