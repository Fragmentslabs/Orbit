/** Routines: list, create, update, delete, run and generate. */

import type { NewRoutineInput, Routine, RoutineModel } from '../routines'

export interface ListRoutinesRequest {
  type: 'routines:list'
}

export interface CreateRoutineRequest {
  type: 'routines:create'
  input: NewRoutineInput
}

export interface UpdateRoutineRequest {
  type: 'routines:update'
  id: string
  patch: Partial<Routine>
}

export interface DeleteRoutineRequest {
  type: 'routines:delete'
  id: string
}

/** "Run now" — the same execution the scheduler does, without touching the schedule. */
export interface RunRoutineRequest {
  type: 'routines:run'
  id: string
}

/**
 * The routine's ONE chat (`routine_<id>`): created on first use and with every execution already
 * synced into it as a message. The answer is that session — the app opens it as any other chat.
 */
export interface ChatRoutineRequest {
  type: 'routines:chat'
  id: string
}

/** Drops the metrics of runs whose chat no longer exists. */
export interface PruneRoutinesRequest {
  type: 'routines:prune-runs'
  sessionIds: string[]
}

export interface GenerateRoutineRequest {
  type: 'routines:generate'
  description: string
  model: RoutineModel
  folders: string[]
  language?: string
  visionAvailable?: boolean
}
