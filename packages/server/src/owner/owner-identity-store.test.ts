import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { OwnerIdentityStore } from './owner-identity-store.js'

void test('stores one Owner identity atomically and rejects a second identity', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'codex-owner-identity-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const store = new OwnerIdentityStore(root)

  assert.equal(await store.getOnlyOwnerId(), null)
  await store.createOwner('owner-a')
  assert.equal(await store.getOnlyOwnerId(), 'owner-a')
  await assert.rejects(store.createOwner('owner-b'), /already exists/u)
  assert.deepEqual(JSON.parse(await readFile(join(root, 'owner.json'), 'utf8')), {
    version: 1,
    ownerId: 'owner-a',
  })
})

void test('rejects corrupt Owner identity data without repairing it', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'codex-owner-identity-'))
  context.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'owner.json')
  const original = '{"version":2,"ownerId":"owner-a"}\n'
  await writeFile(path, original)

  await assert.rejects(
    new OwnerIdentityStore(root).getOnlyOwnerId(),
    /Invalid Owner identity state/u,
  )
  assert.equal(await readFile(path, 'utf8'), original)
})
