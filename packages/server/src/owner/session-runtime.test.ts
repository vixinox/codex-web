import { serviceFixture } from '../test/quality-fixtures.js'
import assert from 'node:assert/strict'
import test from 'node:test'

import { encodeOwnerFrame, parseOwnerFrame, type OwnerFrame } from '@codex-web/protocol/owner'
import type { Logger } from '@codex-web/telemetry/logger'
import { setServerLogger } from '../logger.js'
import { createOwnerMethodRegistry } from './methods.js'
import {
  OwnerSessionRuntime,
  VirtualOwnerTransport,
  type OwnerTransport,
  type OwnerMethodRegistry,
  type OwnerMethodDefinition,
} from './session-runtime.js'

class FakeTransport implements OwnerTransport {
  readonly sent: string[] = []
  closed: { code?: number; reason?: string } | undefined
  pairedDeviceId?: string
  e2eeVerified?: boolean
  enrollmentCandidate?: boolean
  recoveryOnly?: boolean
  kind: 'local' | 'relay' = 'local'
  private messageListener: ((frame: string | Uint8Array) => void) | undefined
  private closeListener: ((reason?: string) => void) | undefined
  sendGate: Promise<void> | undefined

  send(frame: string | Uint8Array): Promise<void> {
    this.sent.push(String(frame))
    return this.sendGate ?? Promise.resolve()
  }

  close(code?: number, reason?: string): void {
    this.closed = { code, reason }
    this.closeListener?.(reason)
  }

  onMessage(listener: (frame: string | Uint8Array) => void): () => void {
    this.messageListener = listener
    return () => (this.messageListener = undefined)
  }

  onClose(listener: (reason?: string) => void): () => void {
    this.closeListener = listener
    return () => (this.closeListener = undefined)
  }

  receive(frame: OwnerFrame | string | Uint8Array): void {
    const encoded =
      typeof frame === 'string' || frame instanceof Uint8Array ? frame : encodeOwnerFrame(frame)
    this.messageListener?.(encoded)
  }
}

function waitFor(predicate: () => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const poll = () => {
      if (predicate()) return resolve()
      if (Date.now() - started > 1000)
        return reject(new Error('Timed out waiting for fake transport.'))
      setTimeout(poll, 1)
    }
    poll()
  })
}

function readFrames(transport: FakeTransport): OwnerFrame[] {
  return transport.sent.map((frame) => {
    const parsed = parseOwnerFrame(frame)
    assert.ok(parsed.ok)
    return parsed.frame
  })
}

function createRuntime(
  transport: FakeTransport,
  methods: ConstructorParameters<typeof OwnerSessionRuntime>[1],
  options: Partial<ConstructorParameters<typeof OwnerSessionRuntime>[2]> = {},
) {
  const runtime = new OwnerSessionRuntime(transport, methods, {
    connectionId: 'connection-1',
    ...options,
  })
  runtime.start()
  return runtime
}

function markVerifiedRelay(transport: FakeTransport) {
  transport.kind = 'relay'
  transport.pairedDeviceId = 'device-1'
  transport.e2eeVerified = true
}

void test('event backlog resets only its subscription without closing the remote connection', async () => {
  const transport = new FakeTransport()
  markVerifiedRelay(transport)
  const runtime = createRuntime(
    transport,
    new Map<string, OwnerMethodDefinition>([
      [
        'events.subscribe',
        {
          access: 'authenticated',
          handle: () => ({
            stream: {
              run: async (emit: (event: unknown) => Promise<void>, signal: AbortSignal) => {
                await emit({
                  cursor: { epoch: 'epoch', sequence: 1 },
                  event: {
                    eventId: 1,
                    type: 'codex.skills/changed',
                    runtime: 'codex',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    payload: { text: 'x'.repeat(400) },
                  },
                })
                await emit({
                  cursor: { epoch: 'epoch', sequence: 2 },
                  event: {
                    eventId: 2,
                    type: 'codex.skills/changed',
                    runtime: 'codex',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    payload: { text: 'x'.repeat(400) },
                  },
                })
                if (!signal.aborted)
                  await new Promise<void>((resolve) =>
                    signal.addEventListener('abort', () => resolve(), { once: true }),
                  )
              },
            },
          }),
        },
      ],
    ]),
    {
      maxQueuedBytes: 1000,
      resumeSession: async () => ({ ownerId: 'owner', sessionId: 'session' }),
    },
  )
  try {
    transport.receive({
      type: 'hello',
      clientId: 'client',
      capabilities: [],
      sessionToken: 'synthetic',
    })
    await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))
    transport.receive({ type: 'request', requestId: 'subscribe', method: 'events.subscribe' })
    await waitFor(() => readFrames(transport).some((frame) => frame.type === 'stream.close'))
    const frames = readFrames(transport)
    assert.ok(
      frames.some(
        (frame) =>
          frame.type === 'stream.event' &&
          typeof frame.event === 'object' &&
          frame.event !== null &&
          'method' in frame.event &&
          frame.event.method === 'events.reset',
      ),
    )
    assert.ok(
      frames.some(
        (frame) => frame.type === 'stream.close' && frame.reason === 'EVENT_BACKPRESSURE',
      ),
    )
    assert.equal(transport.closed, undefined)
    assert.equal(
      frames.some((frame) => frame.type === 'stream.events'),
      false,
    )
  } finally {
    runtime.close()
  }
})

void test('a recovery flag cannot bypass device binding or E2EE admission', async () => {
  const transport = new FakeTransport()
  transport.kind = 'relay'
  transport.recoveryOnly = true
  createRuntime(transport, new Map())
  await waitFor(() => Boolean(transport.closed))
  assert.equal(transport.closed?.code, 1008)
})

void test('a recovery transport cannot resume cached sessions or invoke business methods before Passkey', async () => {
  const transport = new FakeTransport()
  markVerifiedRelay(transport)
  transport.recoveryOnly = true
  let resumed = false
  let businessCalls = 0
  const runtime = createRuntime(
    transport,
    new Map<
      string,
      OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
    >([
      ['business.read', { access: 'authenticated' as const, handle: () => ++businessCalls }],
      [
        'owner.passkey.authentication.options',
        { access: 'public' as const, handle: () => ({ challengeId: 'challenge' }) },
      ],
      [
        'owner.passkey.authentication.verify',
        {
          access: 'public' as const,
          handle: async (_params, context) => {
            await context.authenticate({ ownerId: 'owner', sessionId: 'new-session' })
            context.transport.recoveryOnly = false
            return { authenticated: true }
          },
        },
      ],
    ]),
    {
      resumeSession: async () => {
        resumed = true
        return { ownerId: 'owner', sessionId: 'old-session' }
      },
    },
  )
  transport.receive({
    type: 'hello',
    clientId: 'recovering-device',
    capabilities: [],
    sessionToken: 'old-token',
  })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))
  assert.equal(resumed, false)
  transport.receive({ type: 'request', requestId: 'blocked', method: 'business.read' })
  await waitFor(() =>
    readFrames(transport).some(
      (frame) => frame.type === 'response' && frame.requestId === 'blocked',
    ),
  )
  assert.equal(businessCalls, 0)
  transport.receive({
    type: 'request',
    requestId: 'verify',
    method: 'owner.passkey.authentication.verify',
  })
  await waitFor(() =>
    readFrames(transport).some(
      (frame) => frame.type === 'response' && frame.requestId === 'verify',
    ),
  )
  transport.receive({ type: 'request', requestId: 'allowed', method: 'business.read' })
  await waitFor(() => businessCalls === 1)
  runtime.close()
})

void test('standalone terminal output crosses the Owner stream boundary without a domain envelope', async () => {
  const transport = new FakeTransport()
  const output = {
    type: 'terminal.output',
    terminalId: 'terminal-1',
    sequence: 1,
    deltaBase64: 'aGk=',
  }
  const runtime = createRuntime(
    transport,
    new Map<
      string,
      OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
    >([
      [
        'terminal.subscribe',
        {
          access: 'authenticated' as const,
          handle: () => ({
            stream: {
              run: async (emit: (value: unknown) => Promise<void>) => {
                await emit(output)
              },
            },
          }),
        },
      ],
    ]),
    { localAdmission: { ownerId: 'owner', sessionId: 'admission' } },
  )
  transport.receive({ type: 'hello', clientId: 'browser', capabilities: [] })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))
  transport.receive({ type: 'request', requestId: 'subscribe', method: 'terminal.subscribe' })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'stream.event'))
  const frame = readFrames(transport).find((entry) => entry.type === 'stream.event')
  assert.ok(frame?.type === 'stream.event')
  assert.deepEqual(frame.event, output)
  runtime.close()
})

void test('requires hello first, rejects unsupported fields, and resumes sessions before ready', async () => {
  const transport = new FakeTransport()
  createRuntime(transport, new Map(), {
    resumeSession: async (token) =>
      token === 'valid' ? { ownerId: 'owner-1', sessionId: 's1' } : null,
  })
  transport.receive({ type: 'request', requestId: 'r1', method: 'owner.status' })
  await waitFor(() => transport.closed !== undefined)
  assert.equal(readFrames(transport)[0]?.type, 'close')

  const versionTransport = new FakeTransport()
  createRuntime(versionTransport, new Map())
  versionTransport.receive(
    JSON.stringify({ type: 'hello', unexpected: true, clientId: 'c1', capabilities: [] }),
  )
  await waitFor(() => versionTransport.closed !== undefined)
  assert.deepEqual(readFrames(versionTransport)[0], {
    type: 'close',
    code: 'INVALID_HELLO',
    message: 'Hello frame contains unsupported fields.',
  })

  const resumedTransport = new FakeTransport()
  markVerifiedRelay(resumedTransport)
  createRuntime(resumedTransport, new Map(), {
    resumeSession: async (token) =>
      token === 'valid' ? { ownerId: 'owner-1', sessionId: 's1' } : null,
  })
  resumedTransport.receive({
    type: 'hello',

    clientId: 'c1',
    capabilities: ['threads'],
    sessionToken: 'valid',
  })
  await waitFor(() => readFrames(resumedTransport).some((frame) => frame.type === 'ready'))
  assert.deepEqual(readFrames(resumedTransport)[0], {
    type: 'ready',

    connectionId: 'connection-1',
    authenticated: true,
    ownerId: 'owner-1',
    capabilities: [],
  })
})

void test('local connections consume only server-provided admission and never resume bearer sessions', async () => {
  const transport = new FakeTransport()
  let resumeCalls = 0
  createRuntime(transport, new Map(), {
    localAdmission: { ownerId: 'owner-local', sessionId: 'local:connection-1' },
    resumeSession: async () => {
      resumeCalls += 1
      return null
    },
  })
  transport.receive({
    type: 'hello',
    clientId: 'client-local',
    capabilities: [],
    sessionToken: 'untrusted-local-token',
  })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))
  assert.deepEqual(readFrames(transport)[0], {
    type: 'ready',
    connectionId: 'connection-1',
    authenticated: true,
    ownerId: 'owner-local',
    capabilities: [],
  })
  assert.equal(resumeCalls, 0)

  const relay = new FakeTransport()
  relay.kind = 'relay'
  relay.pairedDeviceId = 'paired-device'
  relay.e2eeVerified = true
  createRuntime(relay, new Map(), {
    localAdmission: { ownerId: 'owner-local', sessionId: 'local:must-not-cross' },
  })
  relay.receive({ type: 'hello', clientId: 'client-remote', capabilities: [] })
  await waitFor(() => readFrames(relay).some((frame) => frame.type === 'ready'))
  const readyFrame = readFrames(relay)[0]
  assert.ok(readyFrame.type === 'ready')
  assert.equal(readyFrame.authenticated, false)
})

void test('rejects removed Conversation RPC aliases with method-not-found', async () => {
  const transport = new FakeTransport()
  const runtime = createRuntime(transport, createOwnerMethodRegistry(serviceFixture({})))
  transport.receive({ type: 'hello', clientId: 'client-1', capabilities: [] })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))
  const retired = [
    'threads.send',
    'threads.cancel',
    'threads.compact',
    'threads.status',
    'userInput.respond',
    'approvals.resolve',
  ]
  for (const [index, method] of retired.entries())
    transport.receive({ type: 'request', requestId: `removed-${index}`, method })
  await waitFor(
    () =>
      readFrames(transport).filter((frame) => frame.type === 'response').length === retired.length,
  )
  for (const frame of readFrames(transport)) {
    if (frame.type !== 'response') continue
    assert.equal(frame.error?.code, 'owner.request.method-not-found')
  }
  runtime.close()
})

void test('gates local and authenticated methods and prevents request replay', async () => {
  const transport = new FakeTransport()
  let calls = 0
  const runtime = createRuntime(
    transport,
    new Map<
      string,
      OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
    >([
      [
        'owner.session.open',
        {
          access: 'public',
          handle: async (_params, context) => {
            await context.authenticate({ ownerId: 'owner-1', sessionId: 'session-1' })
            return { opened: true }
          },
        },
      ],
      ['local.only', { access: 'local', handle: () => ({ ok: true }) }],
      ['private.read', { access: 'authenticated', handle: () => ({ secret: 'projected' }) }],
      [
        'broken.read',
        {
          access: 'public',
          handle: () => {
            throw new Error('apiKey=sk-secret /home/owner/.codex')
          },
        },
      ],
      ['counter.next', { access: 'public', handle: () => ({ count: ++calls }) }],
    ]),
  )
  transport.receive({ type: 'hello', clientId: 'client-1', capabilities: [] })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))

  transport.receive({ type: 'request', requestId: 'private-1', method: 'private.read' })
  transport.receive({ type: 'request', requestId: 'local-1', method: 'local.only' })
  await waitFor(
    () => readFrames(transport).filter((frame) => frame.type === 'response').length === 2,
  )
  assert.deepEqual(
    readFrames(transport)
      .filter((frame) => frame.type === 'response')
      .map((frame) => (frame.type === 'response' ? frame.error?.code : null)),
    ['owner.auth.unauthorized', undefined],
  )

  transport.receive({ type: 'request', requestId: 'open-1', method: 'owner.session.open' })
  await waitFor(() =>
    readFrames(transport).some(
      (frame) => frame.type === 'response' && frame.requestId === 'open-1',
    ),
  )
  transport.receive({ type: 'request', requestId: 'private-2', method: 'private.read' })
  transport.receive({ type: 'request', requestId: 'broken-1', method: 'broken.read' })
  transport.receive({ type: 'request', requestId: 'counter-1', method: 'counter.next' })
  transport.receive({ type: 'request', requestId: 'counter-1', method: 'counter.next' })
  await waitFor(
    () =>
      readFrames(transport).filter(
        (frame) => frame.type === 'response' && frame.requestId === 'counter-1',
      ).length === 2,
  )
  assert.equal(calls, 1)
  const brokenResponse = readFrames(transport).find(
    (frame) => frame.type === 'response' && frame.requestId === 'broken-1',
  )
  assert.ok(brokenResponse && brokenResponse.type === 'response')
  assert.equal(brokenResponse.error?.code, 'owner.internal.unavailable')
  assert.equal(brokenResponse.error?.message, 'The request failed.')
  assert.equal(transport.sent.join('').includes('sk-secret'), false)
  assert.equal(transport.sent.join('').includes('/home/owner'), false)
  assert.equal(runtime !== undefined, true)
})

void test('returns detailed causes only after Owner authentication', async () => {
  const transport = new FakeTransport()
  createRuntime(
    transport,
    new Map<
      string,
      OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
    >([
      [
        'owner.session.open',
        {
          access: 'public',
          handle: async (_params, context) => {
            await context.authenticate({ ownerId: 'owner-1', sessionId: 'session-1' })
            return { opened: true }
          },
        },
      ],
      [
        'public.broken',
        {
          access: 'public',
          handle: () => {
            throw new Error('public detail')
          },
        },
      ],
      [
        'owner.broken',
        {
          access: 'authenticated',
          handle: () => {
            throw new Error('Owner detail C:/private/path')
          },
        },
      ],
    ]),
  )
  transport.receive({ type: 'hello', clientId: 'c1', capabilities: [] })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))
  transport.receive({ type: 'request', requestId: 'public', method: 'public.broken' })
  await waitFor(() =>
    readFrames(transport).some(
      (frame) => frame.type === 'response' && frame.requestId === 'public',
    ),
  )
  const publicError = readFrames(transport).find(
    (frame) => frame.type === 'response' && frame.requestId === 'public',
  )
  assert.ok(publicError?.type === 'response')
  assert.equal(publicError.error?.message, 'The request failed.')
  transport.receive({ type: 'request', requestId: 'auth', method: 'owner.session.open' })
  await waitFor(() =>
    readFrames(transport).some((frame) => frame.type === 'response' && frame.requestId === 'auth'),
  )
  transport.receive({ type: 'request', requestId: 'owner', method: 'owner.broken' })
  await waitFor(() =>
    readFrames(transport).some((frame) => frame.type === 'response' && frame.requestId === 'owner'),
  )
  const ownerError = readFrames(transport).find(
    (frame) => frame.type === 'response' && frame.requestId === 'owner',
  )
  assert.ok(ownerError?.type === 'response')
  assert.equal(ownerError.error?.message, 'Owner detail C:/private/path')
  assert.equal(
    ownerError.error && 'details' in ownerError.error ? ownerError.error.details : undefined,
    undefined,
  )
  assert.equal(JSON.stringify(ownerError).includes('stack'), false)
})

void test('logs the sanitized cause of a Passkey method failure', async () => {
  const transport = new FakeTransport()
  const logLines: string[] = []
  const logger: Logger = {
    child: () => logger,
    debug: (event, fields = {}) => logLines.push(JSON.stringify({ event, fields })),
    info: (event, fields = {}) => logLines.push(JSON.stringify({ event, fields })),
    warn: (event, fields = {}) => logLines.push(JSON.stringify({ event, fields })),
    error: (event, fields = {}) => logLines.push(JSON.stringify({ event, fields })),
  }
  setServerLogger(logger)
  try {
    createRuntime(
      transport,
      new Map<
        string,
        OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
      >([
        [
          'owner.passkey.authentication.options',
          {
            access: 'public',
            handle: () => {
              throw new Error('Unable to create passkey challenge', {
                cause: new Error(
                  'SQLITE_ERROR: no such table: passkey_credential apiKey=sk-test at C:\\Users\\Owner\\private.db',
                ),
              })
            },
          },
        ],
      ]),
    )
    transport.receive({ type: 'hello', clientId: 'passkey-client', capabilities: [] })
    await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))
    transport.receive({
      type: 'request',
      requestId: 'passkey-options',
      method: 'owner.passkey.authentication.options',
    })
    await waitFor(() =>
      readFrames(transport).some(
        (frame) => frame.type === 'response' && frame.requestId === 'passkey-options',
      ),
    )

    const response = readFrames(transport).find(
      (frame) => frame.type === 'response' && frame.requestId === 'passkey-options',
    )
    assert.ok(response && response.type === 'response')
    assert.equal(response.error?.code, 'owner.internal.unavailable')
    assert.match(logLines.join('\n'), /owner.passkey.method-failed/u)
    assert.doesNotMatch(logLines.join('\n'), /sk-test|C:\\Users\\Owner/u)
  } finally {
    setServerLogger({
      child: () => logger,
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    })
  }
})

void test('keeps an encrypted enrollment candidate limited to redemption', async () => {
  const transport = new FakeTransport()
  transport.kind = 'relay'
  transport.e2eeVerified = true
  transport.enrollmentCandidate = true
  let businessCalls = 0
  createRuntime(
    transport,
    new Map<
      string,
      OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
    >([
      [
        'owner.enrollment.redeem',
        { access: 'public' as const, handle: () => ({ redeemed: true }) },
      ],
      ['owner.status', { access: 'public' as const, handle: () => ({ ownerExists: true }) }],
      ['threads.list', { access: 'authenticated' as const, handle: () => ++businessCalls }],
    ]),
  )
  transport.receive({ type: 'hello', clientId: 'login-1', capabilities: [] })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))
  transport.receive({
    type: 'request',
    requestId: 'status-1',
    method: 'owner.status',
  })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'response'))
  const statusResponse = readFrames(transport).find((frame) => frame.type === 'response')
  assert.equal(statusResponse?.type, 'response')
  if (statusResponse?.type === 'response')
    assert.equal(statusResponse.error?.code, 'owner.auth.unauthorized')
  transport.receive({ type: 'request', requestId: 'business-1', method: 'threads.list' })
  await waitFor(
    () => readFrames(transport).filter((frame) => frame.type === 'response').length === 2,
  )
  const response = readFrames(transport).find(
    (frame) => frame.type === 'response' && frame.requestId === 'business-1',
  )
  assert.equal(response?.type, 'response')
  if (response?.type === 'response') assert.equal(response.error?.code, 'owner.auth.unauthorized')
  assert.equal(businessCalls, 0)
  transport.receive({ type: 'request', requestId: 'redeem-1', method: 'owner.enrollment.redeem' })
  await waitFor(
    () => readFrames(transport).filter((frame) => frame.type === 'response').length === 3,
  )
  const redeemed = readFrames(transport).find(
    (frame) => frame.type === 'response' && frame.requestId === 'redeem-1',
  )
  assert.equal(redeemed?.type, 'response')
  if (redeemed?.type === 'response') assert.deepEqual(redeemed.result, { redeemed: true })
})

void test('rejects invalid session resumption before accessing Owner methods', async () => {
  const transport = new FakeTransport()
  let businessCalls = 0
  createRuntime(
    transport,
    new Map<
      string,
      OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
    >([
      [
        'owner.security.status',
        { access: 'local' as const, handle: () => ({ initialized: false }) },
      ],
      ['projects.list', { access: 'authenticated' as const, handle: () => ++businessCalls }],
    ]),
    {
      resumeSession: async () => null,
    },
  )
  transport.receive({
    type: 'hello',

    clientId: 'setup-client',
    capabilities: [],
    sessionToken: 'setup-token',
  })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))
  transport.receive({ type: 'request', requestId: 'security-1', method: 'owner.security.status' })
  transport.receive({ type: 'request', requestId: 'business-1', method: 'projects.list' })
  await waitFor(
    () => readFrames(transport).filter((frame) => frame.type === 'response').length === 2,
  )
  const response = readFrames(transport).find(
    (frame) => frame.type === 'response' && frame.requestId === 'business-1',
  )
  assert.ok(response && response.type === 'response')
  assert.equal(response.error?.code, 'owner.auth.unauthorized')
  assert.equal(businessCalls, 0)
})

void test('opens and explicitly cancels a stream, then cleans active work on disconnect', async () => {
  const transport = new FakeTransport()
  markVerifiedRelay(transport)
  let signal: AbortSignal | undefined
  createRuntime(
    transport,
    new Map<
      string,
      OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
    >([
      [
        'events.subscribe',
        {
          access: 'authenticated',
          handle: (_params, _context) => ({
            result: { subscriptionId: 'sub-1' },
            stream: {
              meta: { subscriptionId: 'sub-1' },
              run: async (emit: (event: unknown) => Promise<void>, streamSignal: AbortSignal) => {
                signal = streamSignal
                await emit({
                  cursor: { epoch: 'epoch-1', sequence: 1 },
                  event: {
                    eventId: 1,
                    type: 'codex.thread/closed',
                    runtime: 'codex',
                    threadId: 'thread-1',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    payload: { threadId: 'thread-1' },
                  },
                })
                await new Promise<void>((resolve) =>
                  streamSignal.addEventListener('abort', () => resolve(), { once: true }),
                )
              },
            },
          }),
        },
      ],
    ]),
    {
      resumeSession: async () => ({ ownerId: 'owner-1', sessionId: 'session-1' }),
    },
  )
  transport.receive({
    type: 'hello',

    clientId: 'client-1',
    capabilities: [],
    sessionToken: 'x',
  })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))
  transport.receive({ type: 'request', requestId: 'events-1', method: 'events.subscribe' })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'stream.events'))
  const open = readFrames(transport).find((frame) => frame.type === 'stream.open')
  assert.ok(open && open.type === 'stream.open')
  transport.receive({ type: 'cancel', streamId: open.streamId })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'stream.close'))
  assert.equal(signal?.aborted, true)

  const invalidTransport = new FakeTransport()
  markVerifiedRelay(invalidTransport)
  let invalidSignal: AbortSignal | undefined
  createRuntime(
    invalidTransport,
    new Map<
      string,
      OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
    >([
      [
        'events.subscribe',
        {
          access: 'authenticated',
          handle: () => ({
            stream: {
              run: async (_emit: (event: unknown) => Promise<void>, streamSignal: AbortSignal) => {
                invalidSignal = streamSignal
                await _emit({ event: { method: 'legacy' } })
                await new Promise<void>((resolve) =>
                  streamSignal.addEventListener('abort', () => resolve(), { once: true }),
                )
              },
            },
          }),
        },
      ],
    ]),
    { resumeSession: async () => ({ ownerId: 'owner-1', sessionId: 'session-1' }) },
  )
  invalidTransport.receive({
    type: 'hello',

    clientId: 'client-1',
    capabilities: [],
    sessionToken: 'x',
  })
  await waitFor(() => readFrames(invalidTransport).some((frame) => frame.type === 'ready'))
  invalidTransport.receive({ type: 'request', requestId: 'events-2', method: 'events.subscribe' })
  await waitFor(() =>
    readFrames(invalidTransport).some(
      (frame) => frame.type === 'stream.close' && frame.reason === 'INVALID_STREAM_EVENT',
    ),
  )
  assert.equal(invalidSignal?.aborted, true)

  const disconnectTransport = new FakeTransport()
  markVerifiedRelay(disconnectTransport)
  let requestSignal: AbortSignal | undefined
  createRuntime(
    disconnectTransport,
    new Map<
      string,
      OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
    >([
      [
        'pending.read',
        {
          access: 'authenticated',
          handle: (_params, context) => {
            requestSignal = context.signal
            return new Promise((resolve) =>
              context.signal.addEventListener('abort', () => resolve(null), { once: true }),
            )
          },
        },
      ],
    ]),
    { resumeSession: async () => ({ ownerId: 'owner-1', sessionId: 'session-1' }) },
  )
  disconnectTransport.receive({
    type: 'hello',

    clientId: 'client-1',
    capabilities: [],
    sessionToken: 'valid',
  })
  await waitFor(() => readFrames(disconnectTransport).some((frame) => frame.type === 'ready'))
  disconnectTransport.receive({ type: 'request', requestId: 'pending-1', method: 'pending.read' })
  await waitFor(() => requestSignal !== undefined)
  disconnectTransport.close(1000, 'client disconnected')
  assert.equal(requestSignal?.aborted, true)
})

void test('times out methods and closes when slow consumers exceed the send queue limit', async () => {
  const timeoutTransport = new FakeTransport()
  createRuntime(
    timeoutTransport,
    new Map<
      string,
      OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
    >([
      [
        'slow',
        {
          access: 'public',
          handle: (_params, context) =>
            new Promise((resolve) =>
              context.signal.addEventListener('abort', () => resolve('late'), { once: true }),
            ),
        },
      ],
    ]),
    { defaultRequestTimeoutMs: 10 },
  )
  timeoutTransport.receive({ type: 'hello', clientId: 'c1', capabilities: [] })
  await waitFor(() => readFrames(timeoutTransport).some((frame) => frame.type === 'ready'))
  timeoutTransport.receive({ type: 'request', requestId: 'timeout-1', method: 'slow' })
  await waitFor(() =>
    readFrames(timeoutTransport).some(
      (frame) => frame.type === 'response' && frame.requestId === 'timeout-1',
    ),
  )
  const timeoutResponse = readFrames(timeoutTransport).find(
    (frame) => frame.type === 'response' && frame.requestId === 'timeout-1',
  )
  assert.ok(timeoutResponse?.type === 'response')
  assert.equal(timeoutResponse.error?.code, 'owner.request.timeout')
  assert.equal(timeoutResponse.error?.retryable, false)
  assert.match(timeoutResponse.error?.message ?? '', /may have reached the runtime/u)

  const slowTransport = new FakeTransport()
  slowTransport.sendGate = new Promise<void>(() => undefined)
  createRuntime(slowTransport, new Map(), { maxQueuedBytes: 50 })
  slowTransport.receive({ type: 'hello', clientId: 'c1', capabilities: [] })
  await waitFor(() => slowTransport.closed !== undefined)
  assert.equal(slowTransport.closed?.reason, 'BACKPRESSURE_LIMIT_EXCEEDED')
})

void test('limits in-flight requests and cancels only the explicitly targeted request', async () => {
  const transport = new FakeTransport()
  let firstSignal: AbortSignal | undefined
  createRuntime(
    transport,
    new Map<
      string,
      OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
    >([
      [
        'slow',
        {
          access: 'public',
          handle: (_params, context) => {
            firstSignal = context.signal
            return new Promise((resolve) =>
              context.signal.addEventListener('abort', () => resolve(null), { once: true }),
            )
          },
        },
      ],
      ['fast', { access: 'public', handle: () => ({ ok: true }) }],
    ]),
    { maxInFlightRequests: 1 },
  )
  transport.receive({ type: 'hello', clientId: 'c1', capabilities: [] })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))
  transport.receive({ type: 'request', requestId: 'slow-1', method: 'slow' })
  await waitFor(() => firstSignal !== undefined)
  transport.receive({ type: 'request', requestId: 'fast-1', method: 'fast' })
  await waitFor(() =>
    readFrames(transport).some(
      (frame) => frame.type === 'response' && frame.requestId === 'fast-1',
    ),
  )
  const limited = readFrames(transport).find(
    (frame) => frame.type === 'response' && frame.requestId === 'fast-1',
  )
  assert.ok(limited && limited.type === 'response')
  assert.equal(limited.error?.code, 'owner.request.limit-exceeded')
  assert.equal(firstSignal?.aborted, false)

  transport.receive({ type: 'cancel', requestId: 'slow-1' })
  await waitFor(() =>
    readFrames(transport).some(
      (frame) => frame.type === 'response' && frame.requestId === 'slow-1',
    ),
  )
  assert.equal(firstSignal?.aborted, true)
  const cancelled = readFrames(transport).find(
    (frame) => frame.type === 'response' && frame.requestId === 'slow-1',
  )
  assert.ok(cancelled && cancelled.type === 'response')
  assert.equal(cancelled.error?.code, 'owner.request.cancelled')
})

void test('rejects relay transports before hello unless pairing and E2EE are verified', async () => {
  const transport = new FakeTransport()
  transport.kind = 'relay'
  createRuntime(transport, new Map())
  await waitFor(() => transport.closed !== undefined)
  assert.equal(transport.closed?.reason, 'UNAUTHORIZED')
})

void test('keeps session close explicit and closes the socket after the response', async () => {
  const transport = new FakeTransport()
  markVerifiedRelay(transport)
  createRuntime(
    transport,
    new Map<
      string,
      OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
    >([
      [
        'owner.session.close',
        {
          access: 'authenticated' as const,
          closeAfterResponse: true,
          handle: () => ({ closed: true }),
        },
      ],
    ]),
    { resumeSession: async () => ({ ownerId: 'owner-1', sessionId: 'session-1' }) },
  )
  transport.receive({
    type: 'hello',

    clientId: 'client-1',
    capabilities: [],
    sessionToken: 'opaque-token',
  })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))
  transport.receive({ type: 'request', requestId: 'close-1', method: 'owner.session.close' })
  await waitFor(() => transport.closed !== undefined)
  assert.equal(transport.closed?.code, 1000)
  assert.ok(readFrames(transport).some((frame) => frame.type === 'response'))
})

void test('virtual remote transport binds verified device identity and carries frames both ways', () => {
  const sent: Array<string | Uint8Array> = []
  const closed: Array<{ code?: number; reason?: string }> = []
  const transport = new VirtualOwnerTransport(
    'device-1',
    (frame) => sent.push(frame),
    (code, reason) => closed.push({ code, reason }),
  )
  let received: string | Uint8Array | undefined
  let closeReason: string | undefined
  transport.onMessage((frame) => (received = frame))
  transport.onClose((reason) => (closeReason = reason))
  transport.receive('owner-request')
  transport.send('owner-response')
  transport.close(1000, 'revoked')

  assert.equal(transport.kind, 'relay')
  assert.equal(transport.pairedDeviceId, 'device-1')
  assert.equal(transport.e2eeVerified, true)
  assert.equal(received, 'owner-request')
  assert.deepEqual(sent, ['owner-response'])
  assert.deepEqual(closed, [{ code: 1000, reason: 'revoked' }])
  assert.equal(closeReason, 'revoked')
  transport.receive('ignored')
  assert.equal(received, 'owner-request')
})

void test('returns an explicit error instead of sending an oversized result frame', async () => {
  const transport = new FakeTransport()
  const runtime = createRuntime(
    transport,
    new Map<
      string,
      OwnerMethodRegistry extends ReadonlyMap<string, infer Definition> ? Definition : never
    >([['large.read', { access: 'public', handle: () => ({ text: 'x'.repeat(1_048_576) }) }]]),
  )
  transport.receive({ type: 'hello', clientId: 'client', capabilities: [] })
  await waitFor(() => readFrames(transport).some((frame) => frame.type === 'ready'))
  transport.receive({ type: 'request', requestId: 'large', method: 'large.read' })
  await waitFor(() =>
    readFrames(transport).some((frame) => frame.type === 'response' && frame.requestId === 'large'),
  )
  const frame = readFrames(transport).find(
    (frameEntry) => frameEntry.type === 'response' && frameEntry.requestId === 'large',
  )
  assert.ok(frame?.type === 'response')
  assert.equal(frame.error?.code, 'owner.protocol.frame-too-large')
  runtime.close()
})
