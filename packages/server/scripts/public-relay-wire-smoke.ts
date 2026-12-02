/** Actual Node/Bun wire smoke. Start a loopback Relay before running this script. */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { WebSocket } from 'ws'
import { encodeFrame, parseFrame, type RelayFrame } from '@codex-web/protocol/relay'
import {
  importSigningPrivateKey,
  signOwnerAttachProof,
  signPairedClientToken,
} from '@codex-web/protocol/relay/crypto'
import { RemoteTrustStore } from '../src/remote/trust-store.js'

const url = process.env.SMOKE_RELAY_URL ?? 'ws://127.0.0.1:8787/ws'
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
  throw new Error('Use a loopback Relay')
const root = await mkdtemp(join(tmpdir(), 'codex-public-relay-wire-'))
const sockets: WebSocket[] = []
async function connect() {
  const socket = new WebSocket(url)
  sockets.push(socket)
  const frames: RelayFrame[] = []
  socket.on('message', (data) => {
    const bytes = Array.isArray(data)
      ? Buffer.concat(data)
      : data instanceof ArrayBuffer
        ? Buffer.from(data)
        : data
    const frame = parseFrame(bytes.toString())
    if (frame) frames.push(frame)
  })
  socket.on('error', () => undefined)
  const wait = (predicate: () => boolean) =>
    new Promise<void>((done, reject) => {
      const deadline = Date.now() + 4000
      const poll = () => {
        if (predicate()) {
          done()
          return
        }
        if (Date.now() > deadline) {
          reject(new Error('Wire smoke timed out'))
          return
        }
        setTimeout(poll, 10)
      }
      poll()
    })
  await wait(() => frames.some((frame) => frame.type === 'relay.challenge'))
  const challenge = frames.find((frame) => frame.type === 'relay.challenge')!
  assert.equal(challenge.type, 'relay.challenge')
  return { socket, frames, challenge, wait }
}
type Identity = Awaited<ReturnType<RemoteTrustStore['identity']>>
async function owner(identity: Identity, signingIdentity = identity) {
  const peer = await connect()
  const connectionId = crypto.randomUUID()
  peer.socket.send(
    encodeFrame({
      type: 'relay.attach',
      version: 2,
      role: 'owner',
      connectionId,
      identity: {
        nodeId: identity.nodeId,
        signingPublicKey: identity.signingPublicKey,
        ownerPublicKey: identity.ownerPublicKey,
        trustEpoch: identity.trustEpoch,
        signature: identity.signature,
      },
      proof: await signOwnerAttachProof(
        await importSigningPrivateKey(signingIdentity.signingPrivateKey),
        identity,
        peer.challenge.nonce,
        connectionId,
      ),
    }),
  )
  return peer
}
async function client(identity: Identity) {
  const peer = await connect()
  const connectionId = crypto.randomUUID()
  const deviceId = crypto.randomUUID()
  const clientToken = await signPairedClientToken(
    await importSigningPrivateKey(identity.signingPrivateKey),
    {
      nodeId: identity.nodeId,
      deviceId,
      trustEpoch: identity.trustEpoch,
      expiresAt: Date.now() + 60_000,
    },
  )
  peer.socket.send(
    encodeFrame({
      type: 'relay.attach',
      version: 2,
      role: 'client',
      connectionId,
      nodeId: identity.nodeId,
      deviceId,
      trustEpoch: identity.trustEpoch,
      clientToken,
    }),
  )
  await peer.wait(() => peer.frames.some((frame) => frame.type === 'relay.ready'))
  return { ...peer, connectionId }
}
try {
  const a = await new RemoteTrustStore(join(root, 'a')).identity()
  const b = await new RemoteTrustStore(join(root, 'b')).identity()
  const ownerA = await owner(a)
  const ownerB = await owner(b)
  await Promise.all([
    ownerA.wait(() => ownerA.frames.some((frame) => frame.type === 'relay.ready')),
    ownerB.wait(() => ownerB.frames.some((frame) => frame.type === 'relay.ready')),
  ])
  const clientA = await client(a)
  const clientB = await client(b)
  clientA.socket.send(
    encodeFrame({
      type: 'relay.forward',
      version: 2,
      connectionId: clientA.connectionId,
      payload: 'opaque-a',
    }),
  )
  clientB.socket.send(
    encodeFrame({
      type: 'relay.forward',
      version: 2,
      connectionId: clientB.connectionId,
      payload: 'opaque-b',
    }),
  )
  await Promise.all([
    ownerA.wait(() =>
      ownerA.frames.some((frame) => frame.type === 'relay.forward' && frame.payload === 'opaque-a'),
    ),
    ownerB.wait(() =>
      ownerB.frames.some((frame) => frame.type === 'relay.forward' && frame.payload === 'opaque-b'),
    ),
  ])
  ownerA.socket.send(
    encodeFrame({
      type: 'relay.forward',
      version: 2,
      connectionId: clientB.connectionId,
      payload: 'cross-node',
    }),
  )
  ownerB.socket.send(
    encodeFrame({
      type: 'relay.forward',
      version: 2,
      connectionId: clientB.connectionId,
      payload: 'same-node',
    }),
  )
  await clientB.wait(() =>
    clientB.frames.some((frame) => frame.type === 'relay.forward' && frame.payload === 'same-node'),
  )
  assert.equal(
    clientB.frames.some(
      (frame) => frame.type === 'relay.forward' && frame.payload === 'cross-node',
    ),
    false,
  )
  const forged = await owner(b, a)
  await forged.wait(() => forged.socket.readyState === WebSocket.CLOSED)
  assert.equal(
    forged.frames.some((frame) => frame.type === 'relay.ready'),
    false,
  )
  const old = await connect()
  let closeCode = 0
  old.socket.on('close', (code) => {
    closeCode = code
  })
  old.socket.send(JSON.stringify({ type: 'relay.attach', version: 1 }))
  await old.wait(() => closeCode !== 0)
  assert.equal(closeCode, 1002)
  ownerA.socket.close()
  await clientA.wait(() => clientA.socket.readyState === WebSocket.CLOSED)
  assert.equal(clientB.socket.readyState, WebSocket.OPEN)
  console.log(
    JSON.stringify({
      ok: true,
      twoOwners: true,
      opaqueForwarding: true,
      crossNodeDenied: true,
      forgedProofDenied: true,
      oldVersionDenied: true,
      ownerLossIsolated: true,
    }),
  )
} finally {
  await Promise.all(
    sockets.map(
      (socket) =>
        new Promise<void>((done) => {
          if (socket.readyState === WebSocket.CLOSED) return done()
          socket.once('close', () => done())
          socket.terminate()
        }),
    ),
  )
  const absolute = resolve(root)
  assert.ok(
    absolute.startsWith(resolve(tmpdir()) + sep) && absolute.includes('codex-public-relay-wire-'),
    'Unexpected temporary cleanup path',
  )
  await rm(absolute, { recursive: true, force: true })
}
