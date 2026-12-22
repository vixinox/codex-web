import * as React from 'react'
import {
  createOwnerRuntime,
  type RequestOptions,
  type StreamHandle,
  type StreamHandlers,
  type StreamRequest,
} from './owner-runtime'
import {
  createOwnerRuntimeController,
  type OwnerRuntimeController as SessionController,
} from './runtime-controller'
import { setOwnerBridge } from '@/lib/bridge/owner-runtime'
import {
  loadConnectionProfile,
  loadConnectionProfileSession,
  saveRenewedConnection,
} from '@/lib/remote/device-key-store'
import { createRelayOwnerSocket } from '@/lib/remote/relay-owner-socket'
import { AUTH_EXPIRED_EVENT } from '@/lib/auth/auth-expiry'
import { remoteSessionExpired } from '@/lib/auth/remote-expiry'
import { presentAppError } from '@/lib/errors/presentation'
import { ownerTargetKind } from './target'

export type OwnerRuntimeController = {
  status: 'idle' | 'connecting' | 'ready' | 'remote-unavailable' | 'failed'
  error: string | null
  isRemote: boolean
  ownerId: string | null
  connectionEpoch: number
  retry: () => Promise<void>
  request: <T = unknown>(
    this: void,
    method: string,
    params?: unknown,
    options?: RequestOptions,
  ) => Promise<T>
  openStream: (this: void, request: StreamRequest, handlers: StreamHandlers) => StreamHandle
  close: (this: void, reason?: string) => void
}

type RuntimeSession = {
  runtime: SessionController
  configureSocket(factory: (url: string) => WebSocket): void
}

const runtimes = new Map<string, RuntimeSession>()
const runtimeDisposalTimers = new Map<SessionController, number>()

export function useOwnerRuntime(connectionProfileId?: string): OwnerRuntimeController {
  const targetKind = ownerTargetKind(window.location.origin)
  const local = targetKind === 'local'
  const selectedProfileId = local ? undefined : connectionProfileId
  const key = local
    ? `local:${window.location.origin}`
    : selectedProfileId
      ? `remote-profile:${selectedProfileId}`
      : 'remote-unavailable'
  const active = local || selectedProfileId !== undefined
  const connection = React.useMemo(() => {
    const existing = runtimes.get(key)
    if (existing) return existing
    let socketFactory = (url: string) => new WebSocket(url)
    const created: RuntimeSession = {
      runtime: createOwnerRuntimeController(createOwnerRuntime((url) => socketFactory(url))),
      configureSocket: (factory) => {
        socketFactory = factory
      },
    }
    runtimes.set(key, created)
    return created
  }, [key])
  const runtime = connection.runtime
  const [snapshot, setSnapshot] = React.useState(() => ({ ...runtime.state }))
  const [connectionEpoch, setConnectionEpoch] = React.useState(0)
  const [connectAttempt, setConnectAttempt] = React.useState(0)
  const authenticated =
    snapshot.transport === 'connected' && snapshot.authentication === 'authenticated'
  const status: OwnerRuntimeController['status'] = !active
    ? 'remote-unavailable'
    : authenticated
      ? 'ready'
      : snapshot.transport === 'connecting' ||
          snapshot.transport === 'reconnecting' ||
          (snapshot.transport === 'failed' && snapshot.reconnectAttempt > 0)
        ? 'connecting'
        : snapshot.transport === 'failed'
          ? 'failed'
          : snapshot.transport === 'connected'
            ? 'failed'
            : 'idle'
  const error =
    status !== 'ready'
      ? (snapshot.error ??
        (local ? 'Local Owner access was rejected.' : 'Remote session is not authenticated.'))
      : null

  React.useEffect(() => {
    if (!active) return undefined
    const pendingDisposal = runtimeDisposalTimers.get(runtime)
    if (pendingDisposal !== undefined) {
      window.clearTimeout(pendingDisposal)
      runtimeDisposalTimers.delete(runtime)
    }
    let live = true
    let wasAuthenticated = false
    let rejectionHandled = false
    let connectionStarted = false
    const rejectRemote = () => {
      if (rejectionHandled || local || !selectedProfileId) return
      rejectionHandled = true
      window.dispatchEvent(
        new CustomEvent(AUTH_EXPIRED_EVENT, { detail: { profileId: selectedProfileId } }),
      )
    }
    let renewalQueue: Promise<void> = Promise.resolve()
    const unsubscribeRenewal = runtime.subscribeNotification((method, params) => {
      if (method !== 'remote.session.renewed' || !selectedProfileId || local) return
      renewalQueue = renewalQueue
        .then(async () => {
          if (
            typeof params !== 'object' ||
            params === null ||
            !('expiresAt' in params) ||
            typeof params.expiresAt !== 'string' ||
            !Number.isFinite(Date.parse(params.expiresAt)) ||
            ('clientToken' in params && typeof params.clientToken !== 'string')
          )
            throw new Error('Owner returned an invalid session renewal.')
          const clientToken =
            'clientToken' in params && typeof params.clientToken === 'string'
              ? params.clientToken
              : undefined
          const profile = await loadConnectionProfile(selectedProfileId)
          if (!profile?.pairedClientToken) throw new Error('Saved remote profile is unavailable.')
          await saveRenewedConnection(selectedProfileId, {
            expiresAt: params.expiresAt,
            ...(clientToken ? { clientToken } : {}),
          })
          return undefined
        })
        .catch(() => {
          runtime.close('SESSION_RENEWAL_FAILED')
          rejectRemote()
        })
    })
    const unsubscribe = runtime.subscribe(() => {
      if (!live) return
      const current = runtime.state
      setSnapshot({ ...current })
      if (current.transport === 'connected' && current.authentication === 'authenticated') {
        setOwnerBridge(runtime)
        if (!wasAuthenticated) setConnectionEpoch((value) => value + 1)
        wasAuthenticated = true
      } else {
        wasAuthenticated = false
        setOwnerBridge(null)
        if (remoteSessionExpired(current)) rejectRemote()
      }
    })
    const connect = async () => {
      if (local) {
        connectionStarted = true
        await runtime.connect({
          url: `${window.location.origin.replace(/^http/u, 'ws')}/ws`,
          clientId: 'owner-app',
          capabilities: ['owner', 'remote-administration'],
        })
        if (!runtime.state.authentication || runtime.state.authentication !== 'authenticated')
          throw new Error('Local Owner access was rejected.')
        return
      }
      if (!selectedProfileId) return
      const profile = await loadConnectionProfile(selectedProfileId)
      const session = await loadConnectionProfileSession(selectedProfileId)
      if (!live) return
      if (
        !profile?.deviceId ||
        !profile.pairedClientToken ||
        profile.trustEpoch === null ||
        !session
      )
        throw new Error('Saved connection is unavailable. Re-enroll this browser.')
      const socketTarget = {
        nodeId: profile.nodeId,
        trustEpoch: profile.trustEpoch,
        clientToken: profile.pairedClientToken,
        deviceId: profile.deviceId,
        publicKey: profile.publicKey,
        privateKey: profile.privateKey,
        expectedOwnerPublicKey: profile.ownerPublicKey,
        expectedSigningPublicKey: profile.signingPublicKey,
      }
      connection.configureSocket(() =>
        createRelayOwnerSocket(profile.relayUrl, {
          ...socketTarget,
          onPairedToken: async (clientToken, expiresAt) => {
            await saveRenewedConnection(selectedProfileId, {
              expiresAt,
              clientToken,
            })
          },
        }),
      )
      connectionStarted = true
      await runtime.connect({
        url: profile.relayUrl,
        sessionToken: session.token,
        clientId: 'owner-remote-app',
        capabilities: ['owner', 'remote-administration'],
      })
      if (runtime.state.authentication !== 'authenticated') {
        rejectRemote()
        throw new Error('Remote session is not authenticated.')
      }
    }
    const connectTimer = window.setTimeout(() => {
      void connect()
        .then(() => {
          if (live && runtime.state.authentication === 'authenticated') setOwnerBridge(runtime)
          return undefined
        })
        .catch((cause: unknown) => {
          if (!live) return undefined
          // Transport failures are already published by the controller. Only setup
          // failures before connect() need a hook-owned error and another profile load.
          if (connectionStarted) return undefined
          setOwnerBridge(null)
          if (runtime.state.reconnectAttempt > 0) return undefined
          setSnapshot({
            ...runtime.state,
            transport: 'failed',
            error: presentAppError(cause, 'Owner connection failed'),
          })
          return undefined
        })
    }, 0)
    const resume = () => {
      if (document.visibilityState !== 'visible') return
      void runtime.checkConnection().catch(() => undefined)
    }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    window.addEventListener('pageshow', resume)
    return () => {
      live = false
      window.clearTimeout(connectTimer)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('online', resume)
      window.removeEventListener('pageshow', resume)
      unsubscribe()
      unsubscribeRenewal()
      setOwnerBridge(null)
      const disposalTimer = window.setTimeout(() => {
        runtimeDisposalTimers.delete(runtime)
        if (runtimes.get(key) === connection) {
          runtime.close('route disposed')
          runtimes.delete(key)
        }
      }, 0)
      runtimeDisposalTimers.set(runtime, disposalTimer)
    }
  }, [active, key, local, runtime, selectedProfileId, connection, connectAttempt])

  const request = React.useCallback<OwnerRuntimeController['request']>(
    (method, params, options) => runtime.request(method, params, options),
    [runtime],
  )
  const openStream = React.useCallback<OwnerRuntimeController['openStream']>(
    (streamRequest, handlers) => runtime.openStream(streamRequest, handlers),
    [runtime],
  )
  const close = React.useCallback<OwnerRuntimeController['close']>(
    (reason) => runtime.close(reason),
    [runtime],
  )

  return {
    status,
    error,
    isRemote: !local,
    ownerId: snapshot.ownerId,
    connectionEpoch,
    retry: async () => {
      if (runtime.state.transport === 'disconnected') setConnectAttempt((value) => value + 1)
      else await runtime.retry()
    },
    request,
    openStream,
    close,
  }
}
