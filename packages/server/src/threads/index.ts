import { projectIdForThread, toThreadSummary, type ThreadSummary } from '../thread-contract.js'
import {
  createThreadAccess,
  type ThreadAccessDependencies,
  type ThreadAccessRequest,
  type ThreadAccessResult,
} from '../thread-access.js'
import {
  createThreadCollection,
  type ThreadCollectionDependencies,
  type ThreadCollectionRequest,
  type ThreadCollectionResult,
} from '../thread-collection.js'
import { threadMatchesIdentity, type ThreadClient } from '../thread-ownership.js'

export type {
  ThreadAccessRequest,
  ThreadAccessResult,
  ThreadClient,
  ThreadCollectionRequest,
  ThreadCollectionResult,
  ThreadSummary,
}

export type ThreadDomainDependencies = ThreadAccessDependencies & ThreadCollectionDependencies

export type ThreadDomain = {
  access(request: ThreadAccessRequest): Promise<ThreadAccessResult>
  list(request: ThreadCollectionRequest): Promise<ThreadCollectionResult>
  projectIdFor(value: unknown): string | null
  summarize(value: unknown, projectId: string | null): ThreadSummary | null
  matchesIdentity(
    client: ThreadClient,
    threadId: string,
    expected: { projectId: string | null; cwd: string },
    archived?: boolean,
    signal?: AbortSignal,
  ): Promise<boolean>
}

/**
 * The single seam for thread ownership, collection, and summaries.
 * Routes should not need to coordinate these lower-level modules independently.
 */
export function createThreadDomain(dependencies: ThreadDomainDependencies): ThreadDomain {
  const access = createThreadAccess(dependencies)
  const collection = createThreadCollection(dependencies)

  return {
    access: access.access,
    list: collection.list,
    projectIdFor: projectIdForThread,
    summarize: toThreadSummary,
    matchesIdentity: threadMatchesIdentity,
  }
}
