import { randomBytes } from 'node:crypto'
import { Hono, type Context, type MiddlewareHandler } from 'hono'
import type { WSEvents } from 'hono/ws'
import {
  encodeFrame,
  isRelayAttachFrame,
  isRelayEnrollmentRegisterFrame,
  isRelayEnrollmentUnregisterFrame,
  parseFrame,
  RELAY_PROTOCOL_VERSION,
  RELAY_CHALLENGE_TTL_MS,
  type ConnectionRole,
} from '@codex-web/protocol/relay'
import { TelemetryErrorCode } from '@codex-web/telemetry/errors'
import type { Logger } from '@codex-web/telemetry/logger'
import {
  mapRelaySocketClose,
  type RelayCloseContext,
  type RelayFailureCode,
} from './close-policy.js'
import { RelayAdmissionController, type AdmissionReservation } from './admission-controller.js'
import { containRelayLogger, nullRelayLogger } from './logging.js'
import { RelayRouter, type RelaySocket } from './relay-router.js'
import { resolveRequestSource, type IpRange } from './source-address.js'

type PeerServer = { requestIP?: (request: Request) => { address: string } | null }
type Env = {
  Bindings: PeerServer & { server?: PeerServer }
  Variables: { reservation: AdmissionReservation | null }
}
export type RelayUpgrade = (factory: (context: Context<Env>) => WSEvents) => MiddlewareHandler<Env>
const encoder = new TextEncoder()

export function createRelayApp<T>(
  router: RelayRouter,
  webSocketAdapter: {
    upgradeWebSocket: RelayUpgrade
    websocket: T
  },
  logger: Logger = nullRelayLogger,
  options: { admission?: RelayAdmissionController; trustedProxies?: readonly IpRange[] } = {},
) {
  const appLogger = containRelayLogger(logger).child({ service: 'relay', component: 'app' })
  const admission = options.admission ?? new RelayAdmissionController()
  const app = new Hono<Env>()
  app.onError((_error, c) => {
    c.get('reservation')?.release()
    appLogger.warn('relay.upgrade.failed', { code: 'upgrade_failure' })
    return new Response('unavailable', { status: 500 })
  })
  app.get('/healthz', (c) =>
    c.json({
      status: 'ok',
      protocolVersion: RELAY_PROTOCOL_VERSION,
      connections: router.connectionCount(),
    }),
  )
  app.use('/ws', async (c, next) => {
    const env = c.env
    const peer = (env?.server ?? env)?.requestIP?.(c.req.raw)?.address
    const source = peer
      ? resolveRequestSource(
          peer,
          c.req.header('x-forwarded-for') ? [c.req.header('x-forwarded-for')!] : [],
          options.trustedProxies ?? [],
        )
      : null
    const result = source ? admission.attempt(source) : { ok: false as const, status: 403 as const }
    if (!result.ok) {
      c.set('reservation', null)
      appLogger.warn('relay.admission.rejected', { code: `source_${result.status}` })
      return new Response('unavailable', { status: result.status })
    }
    const reserved = result.reservation
    let released = false
    let expire: (() => void) | undefined
    const timer = setTimeout(() => {
      expire?.()
      wrapped.release()
    }, 10_000)
    timer.unref?.()
    const wrapped: AdmissionReservation = {
      id: reserved.id,
      source: reserved.source,
      isActive: () => !released && reserved.isActive(),
      onExpired: (handler) => {
        expire = handler
      },
      markAttached() {
        clearTimeout(timer)
        reserved.markAttached()
      },
      release() {
        if (released) return
        released = true
        clearTimeout(timer)
        reserved.release()
      },
    }
    c.set('reservation', wrapped)
    try {
      await next()
      if (c.res.status >= 400) wrapped.release()
    } catch (error) {
      wrapped.release()
      throw error
    }

    return undefined
  })
  app.get(
    '/ws',
    webSocketAdapter.upgradeWebSocket((c) => {
      const reservation = c.get('reservation')
      return reservation
        ? createWebSocketHandlers(router, appLogger, reservation)
        : { onOpen: (_event, ws) => ws.close(1013, 'relay_busy') }
    }),
  )
  return { app, router, admission, websocket: webSocketAdapter.websocket }
}

function createWebSocketHandlers(
  router: RelayRouter,
  logger: Logger,
  reservation: AdmissionReservation,
): WSEvents {
  let sessionId: string | undefined
  let challenge: { nonce: string; expiresAt: number } | undefined
  let closed = false
  let attaching = false
  let timer: ReturnType<typeof setTimeout> | undefined
  function cleanup(close?: { code: number; reason: string }) {
    if (closed) return
    closed = true
    clearTimeout(timer)
    reservation.release()
    if (sessionId) router.detach(sessionId, close)
  }
  function closeSocket(ws: import('hono/ws').WSContext, code: number, reason: string) {
    if (closed) return
    cleanup({ code, reason })
    ws.close(code, reason)
  }
  const socketFor = (ws: import('hono/ws').WSContext): RelaySocket => {
    const raw = ws.raw
    const onPong =
      raw && typeof raw === 'object' && 'onPong' in raw && typeof raw.onPong === 'function'
        ? raw.onPong.bind(raw)
        : null
    return {
      send: (data) =>
        ws.send(
          typeof data === 'string' || data instanceof ArrayBuffer ? data : new Uint8Array(data),
        ),
      close: (code, reason) => closeSocket(ws, code ?? 1000, reason ?? 'closed'),
      ping: () =>
        raw && typeof raw === 'object' && 'ping' in raw && typeof raw.ping === 'function'
          ? raw.ping()
          : undefined,
      onpong: onPong,
      bufferedAmount: () =>
        raw &&
        typeof raw === 'object' &&
        'getBufferedAmount' in raw &&
        typeof raw.getBufferedAmount === 'function'
          ? raw.getBufferedAmount()
          : 0,
    }
  }
  return {
    onOpen(_event, ws) {
      if (!reservation.isActive()) {
        closeSocket(ws, 1008, 'attach_timeout')
        return
      }
      reservation.onExpired?.(() => closeSocket(ws, 1008, 'attach_timeout'))
      challenge = {
        nonce: randomBytes(32).toString('base64url'),
        expiresAt: Date.now() + RELAY_CHALLENGE_TTL_MS,
      }
      ws.send(
        encodeFrame({ type: 'relay.challenge', version: RELAY_PROTOCOL_VERSION, ...challenge }),
      )
      timer = setTimeout(() => {
        if (!sessionId && !closed) closeSocket(ws, 1008, 'attach_timeout')
      }, 10_000)
    },
    async onMessage(event, ws) {
      if (closed) return
      if (typeof event.data !== 'string') {
        closeFor(ws, TelemetryErrorCode.relayFrameInvalid, 'text-frame')
        return
      }
      if (encoder.encode(event.data).byteLength > router.maxFrameBytes) {
        closeFor(ws, TelemetryErrorCode.relayFrameTooLarge, 'frame')
        return
      }
      if (!sessionId) {
        if (encoder.encode(event.data).byteLength > router.maxAttachBytes) {
          closeFor(ws, TelemetryErrorCode.relayFrameTooLarge, 'frame')
          return
        }
        const raw = safeParse(event.data)
        if (raw?.version !== RELAY_PROTOCOL_VERSION) {
          closeSocket(ws, 1002, 'protocol_version_mismatch')
          return
        }
        const frame = parseFrame(event.data)
        if (!isRelayAttachFrame(frame) || !challenge || attaching) {
          const code = TelemetryErrorCode.relayAttachInvalidFrame
          logger.warn('relay.attach.rejected', {
            code,
            ...(frameRole(frame) ? { role: frameRole(frame) } : {}),
          })
          closeFor(ws, code, 'attach')
          return
        }
        attaching = true
        let result
        try {
          result = await router.attach(
            frame,
            socketFor(ws),
            challenge,
            () => !closed && reservation.isActive() && Date.now() < challenge!.expiresAt,
          )
        } catch {
          closeSocket(ws, 1008, 'attach_rejected')
          return
        }
        if (closed) return
        attaching = false
        if (!result.ok) {
          closeFor(ws, result.code, 'attach')
          return
        }
        reservation.markAttached()
        clearTimeout(timer)
        sessionId = result.session.sessionId
        try {
          ws.send(
            encodeFrame({
              type: 'relay.ready',
              version: RELAY_PROTOCOL_VERSION,
              nodeId: result.session.nodeId,
              role: result.session.role,
              connectionId: result.session.connectionId,
              identity: result.session.identity!,
            }),
          )
        } catch {
          closeSocket(ws, 1013, 'relay_busy')
        }
        return
      }
      const control = parseFrame(event.data)
      if (isRelayEnrollmentRegisterFrame(control)) {
        const result = router.registerEnrollmentReference(sessionId, control)
        if (!result.ok) closeFor(ws, result.code, 'enrollment')
        return
      }
      if (isRelayEnrollmentUnregisterFrame(control)) {
        const result = router.unregisterEnrollmentReference(sessionId, control.reference)
        if (!result.ok) closeFor(ws, result.code, 'enrollment')
        return
      }
      const session = router.getSession(sessionId)
      if (!session) {
        closeFor(ws, TelemetryErrorCode.relayConnectionPeerDisconnected, 'session-missing')
        return
      }
      if (control?.type === 'relay.client.token') {
        const result =
          session.role === 'owner'
            ? router.sendPairedClientToken(
                sessionId,
                control.deviceId,
                control.clientToken,
                control.sessionExpiresAt,
              )
            : { ok: false as const, code: TelemetryErrorCode.relayFrameInvalid }
        if (!result.ok) closeFor(ws, result.code, 'frame')
        return
      }
      const result =
        session.role === 'owner'
          ? router.forward(sessionId, event.data)
          : router.forwardFromClient(sessionId, event.data)
      if (!result.ok) closeFor(ws, result.code, 'frame')
    },
    onClose() {
      cleanup()
    },
    onError() {
      cleanup()
      logger.warn('relay.connection.socket-error', {
        ...(sessionId ? { connectionId: sessionId } : {}),
      })
    },
  }
  function closeFor(
    ws: import('hono/ws').WSContext,
    code: RelayFailureCode,
    context: RelayCloseContext,
  ) {
    const close = mapRelaySocketClose(code, context)
    closeSocket(ws, close.code, close.reason)
  }
}

function safeParse(value: string): { version?: unknown } | null {
  try {
    const parsed: unknown = JSON.parse(value)
    return typeof parsed === 'object' && parsed !== null ? parsed : null
  } catch {
    return null
  }
}
function frameRole(frame: unknown): ConnectionRole | undefined {
  if (typeof frame !== 'object' || frame === null || !('role' in frame)) return undefined
  const role = (frame as { role?: unknown }).role
  return role === 'owner' || role === 'client' ? role : undefined
}
