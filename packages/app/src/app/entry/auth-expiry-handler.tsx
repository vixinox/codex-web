import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { AUTH_EXPIRED_EVENT } from '@/lib/auth/auth-expiry'
import { createRemoteExpiryHandler } from '@/lib/auth/remote-expiry'
import { clearConnectionProfileSession } from '@/lib/remote/device-key-store'
import { ownerTargetKind } from '@/lib/owner-ws/target'

export function AuthExpiryHandler() {
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => {
    const expire = createRemoteExpiryHandler({
      clearSession: clearConnectionProfileSession,
      activeProfile: () => sessionStorage.getItem('codex-web:active-connection-profile'),
      clearActiveProfile: () => sessionStorage.removeItem('codex-web:active-connection-profile'),
      navigateToLogin: () => {
        void navigate('/login', { replace: true })
      },
    })
    const handleAuthExpired = (event: Event) => {
      if (location.pathname === '/login' || ownerTargetKind(window.location.origin) === 'local')
        return
      const detail: unknown = event instanceof CustomEvent ? event.detail : undefined
      const profileId =
        detail &&
        typeof detail === 'object' &&
        'profileId' in detail &&
        typeof detail.profileId === 'string'
          ? detail.profileId
          : sessionStorage.getItem('codex-web:active-connection-profile')
      void expire(profileId).catch(() => undefined)
    }

    window.addEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired)
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired)
  }, [location.pathname, navigate])

  return null
}
