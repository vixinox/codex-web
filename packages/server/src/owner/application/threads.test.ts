import assert from 'node:assert/strict'
import test from 'node:test'
import { methodContext, codexFixture } from '../../test/quality-fixtures.js'
import { createThreadOperations } from './threads.js'

const ownerContext = () => methodContext({ owner: { ownerId: 'owner' } })
const threadDomain = {
  access: async () => {
    throw new Error('Unused thread access')
  },
  list: async () => {
    throw new Error('Unused thread list')
  },
}

void test('delete all archived deletes pages across Codex directories and reports partial failures', async () => {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const client = {
    request: async (method: string, params?: Record<string, unknown>) => {
      calls.push({ method, params })
      if (method === 'thread/list') {
        return params?.cursor
          ? {
              data: [{ id: 'thread-b', cwd: 'C:/elsewhere/b', projectId: 'project-b' }],
              nextCursor: null,
            }
          : {
              data: [{ id: 'thread-a', cwd: '/elsewhere/a', projectId: null }],
              nextCursor: 'page-2',
            }
      }
      if (params?.threadId === 'thread-b') throw new Error('Delete failed')
      return {}
    },
  }
  const operations = createThreadOperations({
    codex: codexFixture({
      getReady: async () => client,
      modelCatalog: async () => [],
      markThreadLoaded: () => undefined,
      enqueueTurn: async () => ({}),
      ensureThread: async () => undefined,
    }),
    threadDomain,
  })

  const result = await operations.threadsDeleteAll(ownerContext(), { archived: true })
  assert.deepEqual(result, {
    deleted: false,
    deletedCount: 1,
    failedThreadIds: ['thread-b'],
  })
  const sourceKinds = [
    'cli',
    'vscode',
    'exec',
    'appServer',
    'unknown',
    'subAgent',
    'subAgentReview',
    'subAgentCompact',
    'subAgentThreadSpawn',
    'subAgentOther',
  ]
  assert.deepEqual(calls, [
    {
      method: 'thread/list',
      params: {
        archived: true,
        modelProviders: [],
        sourceKinds,
        limit: 100,
        sortDirection: 'desc',
        sortKey: 'updated_at',
      },
    },
    {
      method: 'thread/delete',
      params: { threadId: 'thread-a' },
    },
    {
      method: 'thread/list',
      params: {
        archived: true,
        modelProviders: [],
        sourceKinds,
        cursor: 'page-2',
        limit: 100,
        sortDirection: 'desc',
        sortKey: 'updated_at',
      },
    },
    {
      method: 'thread/delete',
      params: { threadId: 'thread-b' },
    },
  ])
})

void test('delete all archived rejects repeated cursors before reporting success', async () => {
  let page = 0
  const operations = createThreadOperations({
    codex: codexFixture({
      getReady: async () => ({
        request: async () => ({ data: [], nextCursor: page++ === 0 ? 'repeat' : 'repeat' }),
      }),
      modelCatalog: async () => [],
      markThreadLoaded: () => undefined,
      enqueueTurn: async () => ({}),
      ensureThread: async () => undefined,
    }),
    threadDomain,
  })

  await assert.rejects(operations.threadsDeleteAll(ownerContext(), { archived: true }), {
    code: 'owner.runtime.invalid-response',
  })
})

void test('delete all archived stops on cancellation between serial delete calls', async () => {
  const controller = new AbortController()
  const calls: string[] = []
  const operations = createThreadOperations({
    codex: codexFixture({
      getReady: async () => ({
        request: async (method, params) => {
          calls.push(method)
          if (method === 'thread/list')
            return {
              data: [
                { id: 'thread-a', cwd: 'C:/archive/a', projectId: null },
                { id: 'thread-b', cwd: 'C:/archive/b', projectId: null },
              ],
              nextCursor: null,
            }
          assert.equal(params?.threadId, 'thread-a')
          controller.abort()
          throw new Error('Request cancelled')
        },
      }),
      modelCatalog: async () => [],
      markThreadLoaded: () => undefined,
      enqueueTurn: async () => ({}),
      ensureThread: async () => undefined,
    }),
    threadDomain,
  })
  const context = methodContext({
    owner: { ownerId: 'owner' },
    signal: controller.signal,
  })

  await assert.rejects(operations.threadsDeleteAll(context, { archived: true }), {
    code: 'owner.request.cancelled',
  })
  assert.deepEqual(calls, ['thread/list', 'thread/delete'])
})

void test('delete all archived rejects a missing Thread ID from App Server', async () => {
  const operations = createThreadOperations({
    codex: codexFixture({
      getReady: async () => ({
        request: async () => ({
          data: [{ cwd: 'C:/archive/thread', projectId: null }],
          nextCursor: null,
        }),
      }),
      modelCatalog: async () => [],
      markThreadLoaded: () => undefined,
      enqueueTurn: async () => ({}),
      ensureThread: async () => undefined,
    }),
    threadDomain,
  })

  await assert.rejects(operations.threadsDeleteAll(ownerContext(), { archived: true }), {
    code: 'owner.runtime.invalid-response',
  })
})
