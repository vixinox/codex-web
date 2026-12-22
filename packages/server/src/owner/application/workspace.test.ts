import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { methodContext } from '../../test/quality-fixtures.js'
import { OwnerMethodError } from '../errors.js'
import type { CodexOwnerClient } from '../../codex/owner-port.js'
import { createWorkspaceOperations } from './workspace.js'

void test('project creation uses the existing canonical root and reuses its idempotency key after an ambiguous failure', async (context) => {
  const temporaryRoot = await mkdtemp(path.join(tmpdir(), 'codex-web-project-'))
  context.after(() => rm(temporaryRoot, { recursive: true, force: true }))
  const projectRoot = path.join(temporaryRoot, 'existing-project')
  await mkdir(projectRoot)
  const requests: Array<{ method: string; params?: Record<string, unknown> }> = []
  let failCreate = true
  const client: CodexOwnerClient = {
    request: async (method, params) => {
      requests.push({ method, params })
      if (method === 'project/list') return { data: [], nextCursor: null }
      if (method === 'project/create' && failCreate) {
        failCreate = false
        throw new Error('Connection lost after submission')
      }
      if (method === 'project/create')
        return {
          project: {
            id: 'official-project-id',
            name: 'Demo',
            roots: [{ path: projectRoot }],
          },
        }
      throw new Error(`Unexpected method ${method}`)
    },
  }
  const operations = createWorkspaceOperations({ ensureStarted: async () => client })
  const owner = methodContext({ owner: { ownerId: 'owner' } })
  await assert.rejects(operations.projectCreate(owner, { name: 'Demo', path: projectRoot }), {
    code: new OwnerMethodError('CODEX_UNAVAILABLE').code,
  })
  const created = await operations.projectCreate(owner, { name: 'Demo', path: projectRoot })
  assert.equal(created.id, 'official-project-id')
  const creates = requests.filter(({ method }) => method === 'project/create')
  assert.equal(creates.length, 2)
  assert.deepEqual(creates[0]?.params, creates[1]?.params)
  assert.deepEqual(creates[0]?.params?.roots, [{ path: await realpath(projectRoot) }])
})

void test('project creation rejects missing roots and canonical duplicate roots', async (context) => {
  const temporaryRoot = await mkdtemp(path.join(tmpdir(), 'codex-web-project-'))
  context.after(() => rm(temporaryRoot, { recursive: true, force: true }))
  const projectRoot = path.join(temporaryRoot, 'existing-project')
  await mkdir(projectRoot)
  const client: CodexOwnerClient = {
    request: async (method) => {
      if (method === 'project/list')
        return {
          data: [{ id: 'existing', name: 'Existing', roots: [{ path: projectRoot }] }],
          nextCursor: null,
        }
      throw new Error(`Unexpected method ${method}`)
    },
  }
  const operations = createWorkspaceOperations({ ensureStarted: async () => client })
  const owner = methodContext({ owner: { ownerId: 'owner' } })
  await assert.rejects(
    operations.projectCreate(owner, { name: 'New', path: path.join(temporaryRoot, 'missing') }),
    { code: new OwnerMethodError('INVALID_PARAMS').code },
  )
  await assert.rejects(operations.projectCreate(owner, { name: 'Duplicate', path: projectRoot }), {
    code: new OwnerMethodError('PROJECT_EXISTS').code,
  })
})

void test('project read, list, rename, and delete use official App Server identifiers', async () => {
  const requests: Array<{ method: string; params?: Record<string, unknown> }> = []
  const project = { id: 'project-id', name: 'Renamed', roots: [{ path: 'C:/projects/demo' }] }
  const client: CodexOwnerClient = {
    request: async (method, params) => {
      requests.push({ method, params })
      if (method === 'project/list') return { data: [project], nextCursor: null }
      if (method === 'project/read' || method === 'project/update') return { project }
      if (method === 'project/delete') return {}
      throw new Error(`Unexpected method ${method}`)
    },
  }
  const operations = createWorkspaceOperations({ ensureStarted: async () => client })
  const owner = methodContext({ owner: { ownerId: 'owner' } })
  assert.deepEqual(await operations.projectsList(owner), { projects: [project] })
  assert.deepEqual(await operations.projectRead(owner, { projectId: project.id }), project)
  assert.deepEqual(
    await operations.projectRename(owner, { projectId: project.id, name: project.name }),
    project,
  )
  assert.deepEqual(await operations.projectDelete(owner, { projectId: project.id }), {
    deleted: true,
  })
  assert.deepEqual(requests, [
    { method: 'project/list', params: { limit: 100 } },
    { method: 'project/read', params: { projectId: project.id } },
    { method: 'project/update', params: { projectId: project.id, name: project.name } },
    { method: 'project/delete', params: { projectId: project.id } },
  ])
})
