type AuthenticationState = { transport: string; authentication: string }

/** Only Owner-confirmed rejection/revocation ends a saved remote session. */
export function remoteSessionExpired(state: AuthenticationState) {
  return (
    state.authentication === 'revoked' ||
    (state.transport === 'connected' && state.authentication === 'unauthenticated')
  )
}

export async function expireRemoteProfile(
  profileId: string | null,
  dependencies: {
    clearSession(id: string): Promise<void>
    activeProfile(): string | null
    clearActiveProfile(): void
    navigateToLogin(): void
  },
) {
  if (!profileId) return
  try {
    await dependencies.clearSession(profileId)
  } finally {
    if (dependencies.activeProfile() === profileId) {
      dependencies.clearActiveProfile()
      dependencies.navigateToLogin()
    }
  }
}

/** Deduplicate cleanup per profile while allowing unrelated profiles to expire independently. */
export function createRemoteExpiryHandler(dependencies: Parameters<typeof expireRemoteProfile>[1]) {
  const pending = new Map<string, Promise<void>>()
  return (profileId: string | null): Promise<void> => {
    if (!profileId) return Promise.resolve()
    const existing = pending.get(profileId)
    if (existing) return existing
    const attempt = expireRemoteProfile(profileId, dependencies).finally(() => {
      pending.delete(profileId)
    })
    pending.set(profileId, attempt)
    return attempt
  }
}
