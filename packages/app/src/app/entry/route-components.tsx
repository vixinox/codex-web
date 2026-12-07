import { lazy, Suspense, useEffect } from 'react'
import { Navigate, useLocation } from 'react-router'
import { toast } from '@/components/ui/toast'
import { LoginScreen } from '@/app/composition/screens/login-screen'
import { WorkspaceShell } from '@/app/composition/workspace-shell'
import { useCodexRuntimeController } from '@/app/workspace/runtime/use-codex-runtime-controller'
import { CodexLogo } from '@/components/shared/codex-logo'
import { useOwnerRuntime } from '@/lib/owner-ws/use-owner-runtime'
import { isKnownAppRoute } from '@/app/composition/routes/route-model'
import { ownerTargetKind } from '@/lib/owner-ws/target'
import { useRecoveryNotice } from '@/lib/owner-ws/use-recovery-notice'

export const pageFallback = <div className="min-h-svh bg-background" aria-label="Loading page" />

export const startupPageEnabled = import.meta.env.VITE_ENABLE_STARTUP_PAGE === 'true'

const StartupScreen = startupPageEnabled
  ? lazy(() =>
      import('@/app/composition/screens/startup-screen').then(({ StartupScreen: screen }) => ({
        default: screen,
      })),
    )
  : null

export function StartupRoute() {
  if (!StartupScreen) return null
  return (
    <Suspense fallback={pageFallback}>
      <StartupScreen />
    </Suspense>
  )
}

export function RootRoute() {
  if (ownerTargetKind(window.location.origin) === 'local') return <Navigate to="/app" replace />
  const connectionProfileId = sessionStorage.getItem('codex-web:active-connection-profile')
  if (connectionProfileId)
    return <Navigate to={`/app?connection=${encodeURIComponent(connectionProfileId)}`} replace />
  return <Navigate to="/login" replace />
}

export function CandidateRoute() {
  const location = useLocation()
  const rawState: unknown = location.state
  const routeState =
    rawState && typeof rawState === 'object' && 'connectionProfileId' in rawState ? rawState : null
  const local = ownerTargetKind(window.location.origin) === 'local'
  const profileId = local
    ? undefined
    : typeof routeState?.connectionProfileId === 'string'
      ? routeState.connectionProfileId
      : (new URLSearchParams(location.search).get('connection') ??
        sessionStorage.getItem('codex-web:active-connection-profile') ??
        undefined)

  if (!isKnownAppRoute(location.pathname)) return <Navigate to="/app" replace />
  if (!local && !profileId) return <Navigate to="/login" replace />

  return <AuthenticatedWorkspace key={profileId ?? 'local'} connectionProfileId={profileId} />
}

export function AuthenticatedWorkspace({ connectionProfileId }: { connectionProfileId?: string }) {
  const { status, error, ownerId, isRemote, retry, connectionEpoch } =
    useOwnerRuntime(connectionProfileId)
  const runtime = useCodexRuntimeController(status === 'ready')
  const showRecovery = useRecoveryNotice(
    Boolean(ownerId) && status !== 'ready' && status !== 'failed',
    status === 'failed',
  )

  useEffect(() => {
    if (!runtime.errorEvent) return
    toast.add({
      title: 'Codex could not start',
      description: runtime.errorEvent.message,
      type: 'error',
    })
  }, [runtime.errorEvent])

  if (!ownerId && (status === 'connecting' || status === 'idle'))
    return (
      <div
        className="flex min-h-svh items-center justify-center bg-background text-muted-foreground"
        role="status"
      >
        Connecting Owner…
      </div>
    )
  if (!ownerId && status === 'failed')
    return (
      <div className="min-h-svh bg-background p-8 text-destructive" role="alert">
        <p className="whitespace-pre-wrap">{error}</p>
        <button
          type="button"
          className="mt-4 underline"
          onClick={() => void retry().catch(() => undefined)}
        >
          Retry connection
        </button>
      </div>
    )
  if (runtime.bootstrapping)
    return (
      <main className="flex min-h-svh items-center justify-center bg-background text-foreground">
        <div
          className="flex flex-col items-center gap-4 text-center"
          role="status"
          aria-live="polite"
        >
          <CodexLogo className="size-12" />
          <p className="text-sm text-muted-foreground">Starting Codex...</p>
        </div>
      </main>
    )
  if (!ownerId)
    return (
      <div className="min-h-svh bg-background p-8 text-destructive">
        Owner identity is unavailable.
      </div>
    )
  return (
    <>
      {showRecovery ? (
        <div
          className="fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-3 border-b border-app-border bg-app-surface-raised px-4 py-2 text-sm text-foreground"
          role={status === 'failed' ? 'alert' : 'status'}
        >
          <span className="whitespace-pre-wrap">
            {status === 'failed' ? error : 'Reconnecting… Your conversation and draft are kept.'}
          </span>
          {status === 'failed' ? (
            <button
              type="button"
              className="shrink-0 underline"
              onClick={() => void retry().catch(() => undefined)}
            >
              Retry connection
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="contents">
        <WorkspaceShell
          key={connectionProfileId ?? 'local'}
          userId={ownerId}
          runtime={runtime}
          isRemote={isRemote}
          connectionReady={status === 'ready'}
          connectionEpoch={connectionEpoch}
        />
      </div>
    </>
  )
}

export function LoginRoute() {
  const location = useLocation()
  if (ownerTargetKind(window.location.origin) === 'local') return <Navigate to="/app" replace />
  if (location.pathname === '/app/enroll') return <LoginScreen />
  if (sessionStorage.getItem('codex-web:active-connection-profile'))
    return <Navigate to="/app" replace />
  return <LoginScreen />
}
