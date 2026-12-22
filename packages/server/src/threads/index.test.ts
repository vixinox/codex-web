import assert from 'node:assert/strict'
import test from 'node:test'

import { createThreadDomain } from './index.js'

void test('combines thread access, collection, and safe summary projection', async () => {
  const listRequests: unknown[] = []
  const domain = createThreadDomain({
    codex: {
      getReady: async () => ({
        request: async (method, params) => {
          if (method === 'thread/read')
            return { thread: { id: 'thread-id', cwd: 'C:/test/demo', projectId: 'project-id' } }
          assert.equal(method, 'thread/list')
          listRequests.push(params)
          const expectedProjectId =
            params && typeof params === 'object' && 'projectId' in params
              ? params.projectId
              : undefined
          const allProjects =
            params &&
            typeof params === 'object' &&
            Array.isArray(params.sourceKinds) &&
            params.sourceKinds.length === 10
          return {
            data: [
              ...(expectedProjectId === 'project-id' || allProjects
                ? [
                    {
                      id: 'thread-id',
                      cwd: 'C:/test/demo',
                      projectId: 'project-id',
                      preview: 'A thread',
                      createdAt: 1,
                      updatedAt: 2,
                    },
                  ]
                : []),
              ...(expectedProjectId === null || allProjects
                ? [
                    {
                      id: 'unassigned-thread',
                      cwd: 'C:/test/demo',
                      projectId: null,
                      preview: 'An old thread',
                      createdAt: 3,
                      updatedAt: 4,
                    },
                  ]
                : []),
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
    { ...filters, archived: false, projectId: null },
    { ...filters, archived: false, projectId: 'project-id' },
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
