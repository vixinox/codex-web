import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useCodexRuntimeController } from './use-codex-runtime-controller'

const bridge = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('@/lib/bridge/owner-runtime', () => ({ getOwnerBridge: () => bridge }))

it('keeps the last confirmed Codex state when reconnect and refresh reads fail', async () => {
  bridge.request.mockReset().mockResolvedValue({
    status: 'ready',
    currentCredentialId: 'credential',
    activeCredentialId: 'credential',
  })
  const hook = renderHook(({ ready }) => useCodexRuntimeController(ready), {
    initialProps: { ready: true },
  })
  try {
    await waitFor(() => expect(hook.result.current.model.status).toBe('started'))
    const confirmed = hook.result.current.model
    hook.rerender({ ready: false })
    bridge.request.mockRejectedValue(new Error('Connection closed'))
    hook.rerender({ ready: true })
    await waitFor(() => expect(hook.result.current.errorEvent).not.toBeNull())
    expect(hook.result.current.model).toEqual(confirmed)
    await act(async () => hook.result.current.refresh())
    expect(hook.result.current.model).toEqual(confirmed)
    bridge.request.mockResolvedValue({
      status: 'stopped',
      currentCredentialId: 'credential',
      activeCredentialId: null,
    })
    await act(async () => hook.result.current.refresh())
    expect(hook.result.current.model.status).toBe('stopped')
  } finally {
    hook.unmount()
  }
})
