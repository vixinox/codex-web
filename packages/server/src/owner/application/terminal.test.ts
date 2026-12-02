import assert from 'node:assert/strict'
import test from 'node:test'
import { createTerminalOperations } from './terminal.js'
import { TerminalManager, type TerminalClient } from '../../terminal/manager.js'
import type { OwnerMethodContext } from '../session-runtime.js'

void test('terminal methods derive cwd and shell from authorized state and reject foreign page tokens', async () => {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  const client: TerminalClient = {
    request(method, params = {}) {
      calls.push({ method, params })
      return method === 'command/exec' ? new Promise(() => {}) : Promise.resolve({})
    },
    onEvent: () => () => {},
    onClose: () => () => {},
  }
  const manager = new TerminalManager(1000, async () => ['safe-shell'])
  const operations = createTerminalOperations({
    codex: { getReady: async () => client },
    terminals: manager,
    threadDomain: {
      access: async (request) => {
        assert.equal(request.projectId, 'project')
        return {
          kind: 'owned',
          client,
          rawThread: {},
          projectId: null,
          cwd: '/owned',
          scope: 'user-root',
        }
      },
    },
  })
  const context: OwnerMethodContext = {
    owner: {
      ownerId: 'owner',
      sessionId: 'session',
      clientId: 'client',
      connectionId: 'connection',
      transport: { kind: 'local' },
    },
    connectionId: 'connection',
    signal: new AbortController().signal,
    requestId: 'request',
    transport: {
      kind: 'local',
      send() {},
      close() {},
      onMessage: () => () => {},
      onClose: () => () => {},
    },
    authenticate() {},
    unauthenticate() {},
  }
  const opened = await operations.terminalOpen(context, {
    threadId: 'thread',
    projectId: 'project',
    pageToken: 'a'.repeat(32),
    cwd: '/untrusted',
    command: ['untrusted-shell'],
  })
  assert.equal(calls[0]?.params.cwd, '/owned')
  assert.deepEqual(calls[0]?.params.command, ['safe-shell'])
  const params = { terminalId: opened.terminalId, token: opened.token, pageToken: 'a'.repeat(32) }
  await assert.rejects(
    operations.terminalInput(context, {
      ...params,
      pageToken: 'b'.repeat(32),
      deltaBase64: 'eA==',
    }),
  )
  await assert.rejects(operations.terminalResize(context, { ...params, cols: 0, rows: 10 }))
  await assert.rejects(
    operations.terminalInput({ ...context, owner: null }, { ...params, deltaBase64: 'eA==' }),
  )
  await operations.terminalCloseDevice('local')
  assert.equal(calls.filter((call) => call.method === 'command/exec/terminate').length, 1)
  await operations.terminalShutdown()
})
