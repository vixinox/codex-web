import { afterEach, describe, expect, it } from 'vitest'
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
      request: async <T>() => (await response) as T,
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
  it('consumes sequenced bytes once, serializes input, and preserves session across view lookups', async () => {
    let handlers: StreamHandlers | undefined
    const requests: string[] = []
    setTerminalOwner('owner')
    setOwnerBridge({
      request: async <T>(method: string) => {
        requests.push(method)
        return (method === 'terminal.open' ? { terminalId: 'terminal', token: 'token' } : {}) as T
      },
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
    writeTerminal(entry, 'a')
    writeTerminal(entry, 'b')
    await entry.input
    expect(requests.filter((method) => method === 'terminal.input')).toHaveLength(2)
    await closeTerminal(entry)
    expect(entry.snapshot.status).toBe('exited')
  })
  it('rejects sequence gaps and clears all page session references when switching Owner', async () => {
    let handlers: StreamHandlers | undefined
    setTerminalOwner('owner')
    setOwnerBridge({
      request: async <T>() => ({ terminalId: 'terminal', token: 'token' }) as T,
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
})
