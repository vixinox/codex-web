import { allThreadSources } from './thread-contract.js'

export type ThreadClient = {
  request(
    method: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
    onResponse?: () => void,
  ): Promise<unknown>
}

export async function threadMatchesIdentity(
  client: ThreadClient,
  threadId: string,
  expected: { projectId: string | null; cwd: string },
  archived = false,
  signal?: AbortSignal,
) {
  let cursor: string | undefined
  let pageCount = 0
  const cursors = new Set<string>()
  const threadIds = new Set<string>()
  do {
    pageCount += 1
    if (pageCount > 1_000) throw new Error('Thread list page limit exceeded')
    // oxlint-disable-next-line no-await-in-loop -- Each page depends on the preceding cursor.
    const result = await client.request(
      'thread/list',
      {
        archived,
        modelProviders: [],
        sourceKinds: allThreadSources,
        ...(cursor ? { cursor } : {}),
        limit: 100,
        sortDirection: 'desc',
        sortKey: 'updated_at',
      },
      signal,
    )
    if (!isRecord(result) || !Array.isArray(result.data))
      throw new Error('Thread list response is invalid')
    for (const value of result.data) {
      if (!isRecord(value) || typeof value.id !== 'string' || !value.id)
        throw new Error('Thread list item is invalid')
      if (threadIds.has(value.id)) throw new Error('Thread list contains a duplicate ID')
      threadIds.add(value.id)
      if (value.id !== threadId) continue
      return value.projectId === expected.projectId && value.cwd === expected.cwd
    }
    if (
      result.nextCursor !== undefined &&
      result.nextCursor !== null &&
      (typeof result.nextCursor !== 'string' || !result.nextCursor)
    )
      throw new Error('Thread list cursor is invalid')
    cursor = typeof result.nextCursor === 'string' ? result.nextCursor : undefined
    if (cursor && cursors.has(cursor)) throw new Error('Thread list cursor repeated')
    if (cursor) cursors.add(cursor)
  } while (cursor)
  return false
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
