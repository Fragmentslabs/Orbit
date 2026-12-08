/** Memories: list, create, edit, delete, promote, link and read the document. */

export interface ListMemoriesRequest {
  type: 'memory:list'
}

export interface UpdateMemoryRequest {
  type: 'memory:update'
  id: string
  patch: { text?: string; tags?: string[]; weight?: number }
}

export interface DeleteMemoryRequest {
  type: 'memory:delete'
  id: string
}

export interface PromoteMemoryRequest {
  type: 'memory:promote'
  id: string
}

/** Manual creation (file drop on the memory graph). Desktops only. */
export interface CreateMemoryRequest {
  type: 'memory:create'
  input: {
    text: string
    kind: 'general' | 'project'
    tags?: string[]
    document?: string
    directory?: string
    relatedId?: string
  }
}

/** Draws a relation between two memories (graph). Desktops only. */
export interface LinkMemoriesRequest {
  type: 'memory:link'
  sourceId: string
  targetId: string
}

/** Fetches the .md document attached to a memory (hasDoc). */
export interface GetMemoryDocRequest {
  type: 'memory:doc'
  id: string
}
