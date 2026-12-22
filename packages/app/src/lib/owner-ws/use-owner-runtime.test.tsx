import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AUTH_EXPIRED_EVENT } from '@/lib/auth/auth-expiry'
import { createOwnerRuntimeController, type OwnerRuntimeController } from './runtime-controller'
import { ownerTargetKind } from './target'
import { useOwnerRuntime } from './use-owner-runtime'

vi.mock('./runtime-controller', () => ({ createOwnerRuntimeController: vi.fn() }))
vi.mock('./target', () => ({ ownerTargetKind: vi.fn() }))

describe('Owner authentication notifications', () => {
  it.each(['remote', 'local'] as const)(
    'expires a revoked remote profile once while retaining local admission: %s',
    (target) => {
      vi.useFakeTimers()
      const listeners = new Set<() => void>()
      const unused = () => {
        throw new Error('Unexpected runtime request')
      }
      const controller: OwnerRuntimeController = {
        state: {
          transport: 'connected',
          authentication: 'authenticated',
          runtime: 'ready',
          error: null,
          reconnectAttempt: 0,
          ownerId: 'owner',
        },
        connect: vi.fn().mockResolvedValue(undefined),
        retry: unused,
        checkConnection: vi.fn().mockResolvedValue(undefined),
        switchTarget: unused,
        request: unused,
        openStream: unused,
        waitForConnection: unused,
        subscribeNotification: () => () => {},
        isAuthenticationRejection: () => false,
        close: vi.fn(),
        subscribe(listener) {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
      }
      vi.mocked(ownerTargetKind).mockReturnValue(target)
      vi.mocked(createOwnerRuntimeController).mockReturnValue(controller)
      const expired: unknown[] = []
      const onExpiry = (event: Event) => {
        if (event instanceof CustomEvent) expired.push(event.detail)
      }
      window.addEventListener(AUTH_EXPIRED_EVENT, onExpiry)
      const hook = renderHook(() => useOwnerRuntime('affected-profile'))
      try {
        act(() => {
          listeners.forEach((listener) => listener())
          listeners.forEach((listener) => listener())
        })
        expect(hook.result.current.connectionEpoch).toBe(1)
        act(() => {
          controller.state.transport = 'failed'
          controller.state.authentication = 'unknown'
          listeners.forEach((listener) => listener())
        })
        expect(expired).toEqual([])
        act(() => {
          controller.state.authentication = 'revoked'
          listeners.forEach((listener) => listener())
          listeners.forEach((listener) => listener())
        })
        expect(expired).toEqual(target === 'remote' ? [{ profileId: 'affected-profile' }] : [])
        expect(hook.result.current.status).toBe('failed')
      } finally {
        hook.unmount()
        vi.runOnlyPendingTimers()
        window.removeEventListener(AUTH_EXPIRED_EVENT, onExpiry)
        vi.useRealTimers()
        vi.clearAllMocks()
      }
    },
  )
})
