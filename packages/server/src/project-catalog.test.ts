import assert from 'node:assert/strict'
import test from 'node:test'
import { listCodexProjects, projectIdForThreadPath, readCodexProject } from './project-catalog.js'

const project = { id: 'project-1', name: 'Demo', roots: [{ path: 'C:/work/demo' }] }
const client = (
  request: (method: string, params?: Record<string, unknown>) => Promise<unknown>,
) => ({
  request,
})

void test('lists every App Server project page and preserves returned records', async () => {
  const cursors: unknown[] = []
  const result = await listCodexProjects(
    client(async (_method, params) => {
      cursors.push(params?.cursor)
      return params?.cursor
        ? { data: [project], nextCursor: null }
        : { data: [{ ...project, id: 'project-0' }], nextCursor: 'next' }
    }),
  )
  assert.deepEqual(cursors, [undefined, 'next'])
  assert.deepEqual(
    result.map(({ id }) => id),
    ['project-0', 'project-1'],
  )
})

void test('rejects repeated project cursors and duplicate roots', async () => {
  let page = 0
  await assert.rejects(
    listCodexProjects(
      client(async () => ({ data: page++ === 0 ? [project] : [], nextCursor: 'repeat' })),
    ),
    { code: 'owner.runtime.invalid-response' },
  )
  await assert.rejects(listCodexProjects(client(async () => ({ data: [project, project] }))), {
    code: 'owner.runtime.invalid-response',
  })
})

void test('reads a project by official ID and rejects mismatched identity', async () => {
  const result = await readCodexProject(
    client(async () => ({ project })),
    project.id,
  )
  assert.equal(result.name, project.name)
  await assert.rejects(
    readCodexProject(
      client(async () => ({ project: { ...project, id: 'other' } })),
      project.id,
    ),
    { code: 'owner.runtime.invalid-response' },
  )
})

void test('maps legacy Thread paths to the deepest containing Project root', () => {
  assert.equal(
    projectIdForThreadPath('C:/work/project/src/file.ts', [
      { id: 'parent', roots: ['C:/work/project'] },
      { id: 'nested', roots: ['C:/work/project/src'] },
    ]),
    'nested',
  )
  assert.equal(
    projectIdForThreadPath('C:/work/project-other/file.ts', [
      { id: 'project', roots: ['C:/work/project'] },
    ]),
    null,
  )
})
