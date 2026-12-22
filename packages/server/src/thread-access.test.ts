import assert from 'node:assert/strict'
import test from 'node:test'

import { createThreadAccess } from './thread-access.js'

void test('authorizes a project thread and passes read options to Codex', async () => {
  const requests: Array<{ method: string; params?: Record<string, unknown> }> = []
  const access = createThreadAccess({
    codex: {
      getReady: async () => ({
        request: async (method, params) => {
          requests.push({ method, params })
          if (method === 'thread/read')
            return { thread: { id: 'thread-id', cwd: 'C:/test/demo', projectId: 'project-id' } }
          return {
            data: [{ id: 'thread-id', cwd: 'C:/test/demo', projectId: 'project-id' }],
            nextCursor: null,
          }
        },
      }),
    },
  })

  const result = await access.access({
    userId: 'user-id',
    threadId: 'thread-id',
    projectId: 'project-id',
    mode: 'read',
    includeTurns: true,
  })
  assert.equal(result.kind, 'owned')
  assert.deepEqual(requests, [
    { method: 'thread/read', params: { threadId: 'thread-id', includeTurns: true } },
  ])
})

void test('rejects a root access for a project-owned thread', async () => {
  const access = createThreadAccess({
    codex: {
      getReady: async () => ({
        request: async (method) =>
          method === 'thread/read'
            ? { thread: { id: 'thread-id', cwd: 'C:/test/demo', projectId: 'project-id' } }
            : { data: [], nextCursor: null },
      }),
    },
  })
  const result = await access.access({
    userId: 'user-id',
    threadId: 'thread-id',
    projectId: null,
    mode: 'read',
  })
  assert.deepEqual(result, { kind: 'not_found' })
})

void test('returns start-required without a ready client', async () => {
  const access = createThreadAccess({
    codex: {
      getReady: async () => {
        throw new Error('CODEX_START_REQUIRED')
      },
    },
  })
  assert.deepEqual(
    await access.access({
      userId: 'user-id',
      threadId: 'thread-id',
      projectId: 'project-id',
      mode: 'read',
    }),
    { kind: 'codex_start_required' },
  )
})

void test('accepts an unassigned historical Thread outside the former Web root', async () => {
  const access = createThreadAccess({
    codex: {
      getReady: async () => ({
        request: async () => ({
          thread: { id: 'old-thread', cwd: 'C:/legacy/codex-project', projectId: null },
        }),
      }),
    },
  })
  const result = await access.access({
    userId: 'user-id',
    threadId: 'old-thread',
    projectId: null,
    mode: 'read',
  })
  assert.equal(result.kind, 'owned')
})

void test('rejects mutation when the listed Thread identity or cwd differs from thread/read', async () => {
  const access = createThreadAccess({
    codex: {
      getReady: async () => ({
        request: async (method) =>
          method === 'thread/read'
            ? { thread: { id: 'thread-id', cwd: 'C:/codex/project', projectId: 'project-id' } }
            : {
                data: [{ id: 'thread-id', cwd: 'C:/different/project', projectId: 'project-id' }],
                nextCursor: null,
              },
      }),
    },
  })
  assert.deepEqual(
    await access.access({
      userId: 'user-id',
      threadId: 'thread-id',
      projectId: 'project-id',
      mode: 'mutation',
    }),
    { kind: 'not_found' },
  )
})

void test('validates an unassigned custom-provider Thread across all App Server sources before mutation', async () => {
  const requests: Array<{ method: string; params?: Record<string, unknown> }> = []
  const access = createThreadAccess({
    codex: {
      getReady: async () => ({
        request: async (method, params) => {
          requests.push({ method, params })
          if (method === 'thread/read')
            return { thread: { id: 'exec-thread', cwd: 'C:/external', projectId: null } }
          return {
            data: [
              {
                id: 'exec-thread',
                cwd: 'C:/external',
                projectId: null,
                modelProvider: 'custom-provider',
                source: 'exec',
              },
            ],
            nextCursor: null,
          }
        },
      }),
    },
  })
  const result = await access.access({
    userId: 'user-id',
    threadId: 'exec-thread',
    projectId: null,
    mode: 'mutation',
  })
  assert.equal(result.kind, 'owned')
  assert.deepEqual(requests, [
    {
      method: 'thread/read',
      params: { threadId: 'exec-thread', includeTurns: false },
    },
    {
      method: 'thread/list',
      params: {
        archived: false,
        modelProviders: [],
        sourceKinds: [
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
        ],
        limit: 100,
        sortDirection: 'desc',
        sortKey: 'updated_at',
      },
    },
  ])
})
