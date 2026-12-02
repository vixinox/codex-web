import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { generateKeyPair, serializeKeyPair } from '@codex-web/protocol/relay/crypto'

import { RemoteTrustStore } from './trust-store.js'

async function withDataRoot(run: (dataRoot: string) => Promise<void>) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'codex-web-trust-'))
  try {
    await run(dataRoot)
  } finally {
    await rm(dataRoot, { recursive: true, force: true })
  }
}

async function validKeyPair() {
  return serializeKeyPair(await generateKeyPair())
}

async function writeTrustFile(dataRoot: string, value: unknown) {
  await mkdir(dataRoot, { recursive: true })
  await writeFile(
    join(dataRoot, 'remote-trust.json'),
    typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`,
    'utf8',
  )
}

void test('lists paired devices and revokes one device without disturbing another', async () => {
  await withDataRoot(async (dataRoot) => {
    const store = new RemoteTrustStore(dataRoot)
    const clientA = await serializeKeyPair(await generateKeyPair())
    const clientB = await serializeKeyPair(await generateKeyPair())
    const deviceA = await store.trustPeer(clientA.publicKey)
    const deviceB = await store.trustPeer(clientB.publicKey)

    const devices = await store.listPeers()
    assert.equal(devices.length, 2)
    assert.equal('publicKey' in (devices[0] ?? {}), false)
    const revokedId = deviceA
    const remainingId = deviceB
    const revokedKey = await store.revokePeer(revokedId)
    assert.ok(revokedKey)
    assert.equal(await store.isAuthorized(revokedKey), false)
    assert.deepEqual(await store.listPeers(), [devices[1]])
    assert.ok(remainingId)
    const identity = await store.identity()
    await store.clearPeers()
    const reloaded = new RemoteTrustStore(dataRoot)
    assert.deepEqual(await reloaded.listPeers(), [])
    const reloadedIdentity = await reloaded.identity()
    assert.equal(reloadedIdentity.nodeId, identity.nodeId)
    assert.equal(reloadedIdentity.signingPublicKey, identity.signingPublicKey)
    assert.equal(reloadedIdentity.ownerPublicKey, identity.ownerPublicKey)
  })
})

void test('persists a stable v2 signing identity without a rotation operation', async () => {
  await withDataRoot(async (dataRoot) => {
    const store = new RemoteTrustStore(dataRoot)
    const first = await store.identity()

    const reloaded = new RemoteTrustStore(dataRoot)
    const second = await reloaded.identity()
    assert.equal(second.nodeId, first.nodeId)
    assert.equal(second.signingPublicKey, first.signingPublicKey)
    assert.equal(second.ownerPublicKey, first.ownerPublicKey)
  })
})

void test('concurrent initialization shares one identity and completes its persistence before returning', async () => {
  await withDataRoot(async (dataRoot) => {
    const store = new RemoteTrustStore(dataRoot)
    const identities = await Promise.all(Array.from({ length: 8 }, () => store.identity()))
    assert.equal(new Set(identities.map((identity) => identity.nodeId)).size, 1)
    const saved = JSON.parse(await readFile(join(dataRoot, 'remote-trust.json'), 'utf8'))
    assert.equal(saved.nodeId, identities[0].nodeId)
  })
})

void test('valid v2 trust data rejects unknown fields, invalid peer dates and mismatched key pairs', async () => {
  await withDataRoot(async (dataRoot) => {
    const store = new RemoteTrustStore(dataRoot)
    await store.trustPeer((await validKeyPair()).publicKey)
    const raw = await readFile(join(dataRoot, 'remote-trust.json'), 'utf8')
    const other = await validKeyPair()
    type MutableState = Record<string, unknown> & {
      peers: Record<string, unknown>[]
      keyPair: Record<string, unknown>
    }
    const mutations: ((state: MutableState) => void)[] = [
      (state) => {
        state.extra = true
      },
      (state) => {
        state.peers[0].extra = true
      },
      (state) => {
        state.peers[0].createdAt = 'invalid'
      },
      (state) => {
        state.keyPair.publicKey = other.publicKey
      },
      (state) => {
        state.nodeId = 'A'.repeat(43)
      },
      (state) => {
        state.peers.push({ ...state.peers[0] })
      },
    ]
    for (const mutate of mutations) {
      const state = JSON.parse(raw)
      mutate(state)
      const changed = JSON.stringify(state)
      // oxlint-disable-next-line no-await-in-loop -- Each corruption probe writes and verifies the same trust file before the next probe.
      await writeTrustFile(dataRoot, changed)
      // oxlint-disable-next-line no-await-in-loop -- Each corruption probe writes and verifies the same trust file before the next probe.
      await assert.rejects(new RemoteTrustStore(dataRoot).load())
      // oxlint-disable-next-line no-await-in-loop -- Each corruption probe writes and verifies the same trust file before the next probe.
      assert.equal(await readFile(join(dataRoot, 'remote-trust.json'), 'utf8'), changed)
    }
  })
})

void test('reports whether trusting a client key created or reused a device', async () => {
  await withDataRoot(async (dataRoot) => {
    const store = new RemoteTrustStore(dataRoot)
    const clientKey = (await validKeyPair()).publicKey
    const created = await store.trustPeerWithStatus(clientKey)
    const reused = await store.trustPeerWithStatus(clientKey)

    assert.equal(created.created, true)
    assert.equal(reused.created, false)
    assert.equal(reused.deviceId, created.deviceId)
    assert.equal((await store.listPeers()).length, 1)
  })
})

void test('rejects a corrupt trust file instead of repairing it', async () => {
  const keyPair = await validKeyPair()
  const clientKey = (await validKeyPair()).publicKey
  const base = () => ({
    nodeId: 'node-1',
    trustEpoch: 2,
    keyPair,
    peers: [
      { id: 'peer-1', publicKey: clientKey, createdAt: new Date().toISOString(), lastSeenAt: null },
    ],
  })

  const cases: Array<{ name: string; mutate: (state: Record<string, unknown>) => void }> = [
    {
      name: 'missing nodeId',
      mutate: (state) => {
        delete state.nodeId
      },
    },
    {
      name: 'non-integer trustEpoch',
      mutate: (state) => {
        state.trustEpoch = 1.5
      },
    },
    {
      name: 'peer entry missing publicKey',
      mutate: (state) => {
        state.peers = [{ id: 'peer-1', createdAt: new Date().toISOString(), lastSeenAt: null }]
      },
    },
    {
      name: 'two peers sharing one publicKey',
      mutate: (state) => {
        state.peers = [
          {
            id: 'peer-1',
            publicKey: clientKey,
            createdAt: new Date().toISOString(),
            lastSeenAt: null,
          },
          {
            id: 'peer-2',
            publicKey: clientKey,
            createdAt: new Date().toISOString(),
            lastSeenAt: null,
          },
        ]
      },
    },
  ]

  for (const { name, mutate } of cases) {
    // oxlint-disable-next-line no-await-in-loop -- Each corruption probe writes and verifies the same trust file before the next probe.
    await withDataRoot(async (dataRoot) => {
      const state = base()
      mutate(state)
      const before = `${JSON.stringify(state, null, 2)}\n`
      await writeTrustFile(dataRoot, before)

      const store = new RemoteTrustStore(dataRoot)
      await assert.rejects(() => store.load(), name)

      // A corrupt file must be left untouched: no rewrite, no fresh identity minted.
      assert.equal(await readFile(join(dataRoot, 'remote-trust.json'), 'utf8'), before, name)
    })
  }
})

void test('rejects an old trust file without a v2 identity rather than repairing it', async () => {
  await withDataRoot(async (dataRoot) => {
    const keyPair = await validKeyPair()
    const clientKey = (await validKeyPair()).publicKey
    await writeTrustFile(dataRoot, {
      nodeId: 'node-legacy',
      trustEpoch: 3,
      keyPair,
      peers: [{ publicKey: clientKey, createdAt: new Date().toISOString(), lastSeenAt: null }],
    })

    const store = new RemoteTrustStore(dataRoot)
    await assert.rejects(() => store.load(), /Invalid remote trust state/)
  })
})
