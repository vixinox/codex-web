import { afterEach, describe, expect, it, vi } from 'vitest'
import { setOwnerBridge } from '@/lib/bridge/owner-runtime'
import {
  closeTerminal,
  openTerminal,
  setTerminalOwner,
  terminalFor,
  writeTerminal,
} from './terminal-store'
import type { StreamHandlers } from '@/lib/owner-ws/owner-runtime'

afterEach(() => {
  setTerminalOwner(null)
  setOwnerBridge(null)
})
describe('terminal page state', () => {
  it('does not attach a delayed open response after the Owner has changed', async () => {
    let finish!: (value: { terminalId: string; token: string }) => void
    const response = new Promise<{ terminalId: string; token: string }>((resolve) => {
      finish = resolve
    })
    let attached = false
    setTerminalOwner('owner')
    setOwnerBridge({
      request: vi.fn().mockImplementation(() => response),
      openStream: () => {
        attached = true
        return { streamId: 'stream', cancel() {} }
      },
    })
    const entry = terminalFor('thread')
    const pending = openTerminal(entry)
    setTerminalOwner('other')
    finish({ terminalId: 'old-terminal', token: 'old-token' })
    await pending
    expect(attached).toBe(false)
    expect(entry.snapshot.status).toBe('exited')
    expect(terminalFor('thread')).not.toBe(entry)
  })
  it('consumes sequenced bytes once and preserves session across view lookups', async () => {
    let handlers: StreamHandlers | undefined
    setTerminalOwner('owner')
    setOwnerBridge({
      request: vi.fn().mockImplementation(async (method: string) => {
        return method === 'terminal.open' ? { terminalId: 'terminal', token: 'token' } : {}
      }),
      openStream: (_request, value) => {
        handlers = value
        return { streamId: 'stream', cancel() {} }
      },
    })
    const entry = terminalFor('thread')
    await openTerminal(entry)
    expect(terminalFor('thread')).toBe(entry)
    handlers?.onEvent({
      type: 'terminal.output',
      terminalId: 'terminal',
      sequence: 1,
      deltaBase64: 'aGk=',
    })
    handlers?.onEvent({
      type: 'terminal.output',
      terminalId: 'terminal',
      sequence: 1,
      deltaBase64: 'aGk=',
    })
    expect(new TextDecoder().decode(entry.chunks[0])).toBe('hi')
    expect(entry.chunks).toHaveLength(1)
    await closeTerminal(entry)
    expect(entry.snapshot.status).toBe('exited')
  })
  it('rejects sequence gaps and clears all page session references when switching Owner', async () => {
    let handlers: StreamHandlers | undefined
    setTerminalOwner('owner')
    setOwnerBridge({
      request: vi.fn().mockResolvedValue({ terminalId: 'terminal', token: 'token' }),
      openStream: (_request, value) => {
        handlers = value
        return { streamId: 'stream', cancel() {} }
      },
    })
    const entry = terminalFor('thread')
    await openTerminal(entry)
    handlers?.onEvent({
      type: 'terminal.output',
      terminalId: 'terminal',
      sequence: 2,
      deltaBase64: 'aGk=',
    })
    expect(entry.snapshot.status).toBe('failed')
    expect(entry.chunks).toHaveLength(0)
    setTerminalOwner('other')
    expect(terminalFor('thread')).not.toBe(entry)
  })
  it('waits for each input acknowledgement and never retries an uncertain write', async () => {
    const first = Promise.withResolvers<unknown>()
    const request = vi.fn().mockImplementation((method: string) => {
      if (method === 'terminal.open')
        return Promise.resolve({ terminalId: 'terminal', token: 'token' })
      return first.promise
    })
    setTerminalOwner('owner')
    setOwnerBridge({ request, openStream: () => ({ streamId: 'stream', cancel() {} }) })
    const entry = terminalFor('serialized')
    await openTerminal(entry)
    request.mockClear()
    writeTerminal(entry, 'a'.repeat(16 * 1024 + 3))
    writeTerminal(entry, 'b')
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1))
    expect(entry.inputBytes).toBe(16 * 1024 + 4)
    const pending = entry.input
    first.reject(new Error('acknowledgement lost'))
    await pending
    expect(request).toHaveBeenCalledTimes(1)
    expect(entry.snapshot.status).toBe('failed')
    expect(entry.inputBytes).toBe(0)
  })
  it('sends queued chunks in order and releases their byte accounting', async () => {
    const first = Promise.withResolvers<unknown>()
    const request = vi.fn().mockResolvedValue({ terminalId: 'terminal', token: 'token' })
    setTerminalOwner('owner')
    setOwnerBridge({ request, openStream: () => ({ streamId: 'stream', cancel() {} }) })
    const entry = terminalFor('ordered')
    await openTerminal(entry)
    request
      .mockReset()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValue({})
    writeTerminal(entry, 'a')
    writeTerminal(entry, 'b')
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1))
    expect(entry.inputBytes).toBe(2)
    first.resolve({})
    await entry.input
    expect(request.mock.calls.map(([, params]) => params.deltaBase64)).toEqual(['YQ==', 'Yg=='])
    expect(entry.inputBytes).toBe(0)
    expect(entry.snapshot.status).toBe('running')
  })
})
