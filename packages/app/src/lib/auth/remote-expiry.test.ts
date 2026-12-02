import { describe, expect, it, vi } from 'vitest'
import {
  expireRemoteProfile,
  remoteSessionExpired,
  createRemoteExpiryHandler,
} from './remote-expiry'

describe('remote session expiry', () => {
  it('expires confirmed revocation and admission rejection, retaining network failures', () => {
    expect(remoteSessionExpired({ transport: 'failed', authentication: 'revoked' })).toBe(true)
    expect(
      remoteSessionExpired({ transport: 'connected', authentication: 'unauthenticated' }),
    ).toBe(true)
    for (const authentication of ['authenticated', 'unknown', 'version-mismatch'])
      expect(remoteSessionExpired({ transport: 'failed', authentication })).toBe(false)
  })
  it('clears only the rejected profile and does not redirect a replacement profile', async () => {
    const dependencies = {
      clearSession: vi.fn().mockResolvedValue(undefined),
      clearActiveProfile: vi.fn(),
      navigateToLogin: vi.fn(),
      activeProfile: () => 'replacement',
    }
    await expireRemoteProfile('rejected', dependencies)
    expect(dependencies.clearSession).toHaveBeenCalledExactlyOnceWith('rejected')
    expect(dependencies.clearActiveProfile).not.toHaveBeenCalled()
    expect(dependencies.navigateToLogin).not.toHaveBeenCalled()
    await expireRemoteProfile(null, dependencies)
    expect(dependencies.clearSession).toHaveBeenCalledTimes(1)
  })
  it('leaves the expired workspace even if protected storage cleanup fails', async () => {
    const failure = new Error('storage failure')
    const dependencies = {
      clearSession: vi.fn().mockRejectedValue(failure),
      activeProfile: () => 'rejected',
      clearActiveProfile: vi.fn(),
      navigateToLogin: vi.fn(),
    }
    await expect(expireRemoteProfile('rejected', dependencies)).rejects.toBe(failure)
    expect(dependencies.clearActiveProfile).toHaveBeenCalledOnce()
    expect(dependencies.navigateToLogin).toHaveBeenCalledOnce()
  })
  it('deduplicates per profile and releases the guard after missing identity or storage failure', async () => {
    const gate = Promise.withResolvers<void>()
    const clearSession = vi.fn().mockReturnValueOnce(gate.promise).mockResolvedValue(undefined)
    const expire = createRemoteExpiryHandler({
      clearSession,
      activeProfile: () => null,
      clearActiveProfile: vi.fn(),
      navigateToLogin: vi.fn(),
    })
    await expire(null)
    const first = expire('a')
    const failed = first.catch((error: unknown) => error)
    expect(expire('a')).toBe(first)
    await expire('b')
    expect(clearSession.mock.calls.map(([id]) => id)).toEqual(['a', 'b'])
    gate.reject(new Error('synthetic cleanup failure'))
    await expect(failed).resolves.toBeInstanceOf(Error)
    await expire('a')
    expect(clearSession.mock.calls.map(([id]) => id)).toEqual(['a', 'b', 'a'])
  })
})
