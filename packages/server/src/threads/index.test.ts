import assert from 'node:assert/strict'
import test from 'node:test'

import { createThreadDomain } from './index.js'

void test('combines thread access, collection, and safe summary projection', async () => {
  const listRequests: unknown[] = []
  const domain = createThreadDomain({
    codex: {
      getReady: async () => ({
        request: async (method, params) => {
          if (method === 'project/list')
            return {
              data: [
                { id: 'project-id', name: 'Project', roots: [{ path: 'C:/projects/project' }] },
              ],
            }
          if (method === 'thread/read')
            return { thread: { id: 'thread-id', cwd: 'C:/test/demo', projectId: 'project-id' } }
          assert.equal(method, 'thread/list')
          listRequests.push(params)
          return {
            data: [
              {
                id: 'thread-id',
                cwd: 'C:/test/demo',
                projectId: 'project-id',
                preview: 'A thread',
                createdAt: 1,
                updatedAt: 2,
              },
              {
                id: 'unassigned-thread',
                cwd: 'C:/test/demo',
                projectId: null,
                preview: 'An old thread',
                createdAt: 3,
                updatedAt: 4,
              },
            ],
            nextCursor: null,
          }
        },
      }),
    },
  })

  const unassigned = await domain.list({
    userId: 'user-id',
    limit: 25,
    archived: false,
  })
  assert.deepEqual(unassigned, {
    kind: 'ok',
    data: [
      {
        id: 'unassigned-thread',
        projectId: null,
        title: 'An old thread',
        status: 'notLoaded',
        createdAt: 3,
        updatedAt: 4,
        recencyAt: null,
        modelProvider: 'unknown',
      },
    ],
    nextCursor: null,
  })

  const access = await domain.access({
    userId: 'user-id',
    threadId: 'thread-id',
    projectId: 'project-id',
    mode: 'read',
  })
  assert.equal(access.kind, 'owned')

  const listed = await domain.list({
    userId: 'user-id',
    projectId: 'project-id',
    limit: 25,
    archived: false,
  })
  assert.deepEqual(listed, {
    kind: 'ok',
    data: [
      {
        id: 'thread-id',
        projectId: 'project-id',
        title: 'A thread',
        status: 'notLoaded',
        createdAt: 1,
        updatedAt: 2,
        recencyAt: null,
        modelProvider: 'unknown',
      },
    ],
    nextCursor: null,
  })

  const archived = await domain.list({
    userId: 'user-id',
    allProjects: true,
    limit: 25,
    archived: true,
  })
  assert.equal(archived.kind, 'ok')
  if (archived.kind === 'ok') {
    assert.deepEqual(
      archived.data.map((thread) => thread.id),
      ['thread-id', 'unassigned-thread'],
    )
  }

  const filters = {
    modelProviders: [],
    sourceKinds: ['cli', 'vscode', 'exec', 'appServer', 'unknown'],
    limit: 25,
    sortDirection: 'desc',
    sortKey: 'updated_at',
  }
  assert.deepEqual(listRequests, [
    { ...filters, archived: false },
    { ...filters, archived: false },
    {
      archived: true,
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
      limit: 25,
      sortDirection: 'desc',
      sortKey: 'updated_at',
    },
  ])

  assert.equal(domain.projectIdFor({ projectId: 'project-id' }), 'project-id')
})

void test('filters Project and root Threads from response project IDs across pages', async () => {
  const requests: Array<{ method: string; params?: Record<string, unknown> | null }> = []
  const domain = createThreadDomain({
    codex: {
      getReady: async () => ({
        request: async (method, params) => {
          if (method === 'project/list')
            return {
              data: [
                {
                  id: 'requested-project',
                  name: 'Requested project',
                  roots: [{ path: 'C:/requested-project' }],
                },
              ],
            }
          requests.push({ method, params })
          if (params?.cursor === undefined)
            return {
              data: [
                {
                  id: 'other-project-thread',
                  cwd: 'C:/other-project',
                  projectId: 'other-project',
                  preview: 'Other project',
                  createdAt: 1,
                  updatedAt: 2,
                },
                {
                  id: 'unassigned-thread',
                  cwd: 'C:/unassigned',
                  projectId: null,
                  preview: 'Unassigned',
                  createdAt: 3,
                  updatedAt: 4,
                },
              ],
              nextCursor: 'page-2',
            }
          return {
            data: [
              {
                id: 'requested-project-thread',
                cwd: 'C:/requested-project',
                projectId: 'requested-project',
                preview: 'Requested project',
                createdAt: 5,
                updatedAt: 6,
              },
            ],
            nextCursor: null,
          }
        },
      }),
    },
  })

  const firstProjectPage = await domain.list({
    userId: 'user-id',
    projectId: 'requested-project',
    limit: 25,
    archived: false,
  })
  assert.equal(firstProjectPage.kind, 'ok')
  if (firstProjectPage.kind === 'ok')
    assert.deepEqual(
      firstProjectPage.data.map(({ id }) => id),
      ['requested-project-thread'],
    )
  assert.deepEqual(
    requests.filter(({ method }) => method === 'thread/list').map(({ params }) => params?.cursor),
    [undefined, 'page-2'],
  )
  const secondProjectPage = await domain.list({
    userId: 'user-id',
    projectId: 'requested-project',
    cursor: 'page-2',
    limit: 25,
    archived: false,
  })
  assert.equal(secondProjectPage.kind, 'ok')
  if (secondProjectPage.kind === 'ok')
    assert.deepEqual(
      secondProjectPage.data.map(({ id }) => id),
      ['requested-project-thread'],
    )

  const rootPage = await domain.list({
    userId: 'user-id',
    limit: 25,
    archived: false,
  })
  assert.equal(rootPage.kind, 'ok')
  if (rootPage.kind === 'ok')
    assert.deepEqual(
      rootPage.data.map(({ id }) => id),
      ['unassigned-thread'],
    )
  assert.ok(
    requests
      .filter(({ method }) => method === 'thread/list')
      .every(({ params }) => !params || !Object.hasOwn(params, 'projectId')),
  )
})
