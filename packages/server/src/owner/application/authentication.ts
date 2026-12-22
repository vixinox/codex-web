import type { OwnerMethodContext } from '../session-runtime.js'
import { requireOwner } from '../owner-context.js'
import { OwnerMethodError } from '../errors.js'
import { safeId } from './validation.js'
import type { OwnerConnector } from '../../remote/connector.js'
import type { createOwnerAuthDomain } from '../auth-domain.js'
import type { createDeviceManagement } from '../device-management.js'
import type { OwnerTransport } from '../session-runtime.js'

type Dependencies = {
  ownerId?: string
  remote?: OwnerConnector
  authDomain: ReturnType<typeof createOwnerAuthDomain> | undefined
  devices: ReturnType<typeof createDeviceManagement>
  options: { appOrigin?: string; remoteRelayUrl?: string }
  closeTerminals?: (ownerId: string, deviceId?: string) => Promise<void>
}

export function createAuthenticationOperations(dependencies: Dependencies) {
  const { authDomain, devices, options } = dependencies
  return {
    async ownerStatus(context: OwnerMethodContext) {
      const ownerExists = Boolean(dependencies.ownerId)
      return {
        ownerExists,
        authenticated: context.owner !== null,
        ...(context.owner ? { ownerId: context.owner.ownerId } : {}),
        appOrigin: options.appOrigin ?? null,
      }
    },

    async enrollmentRedeem(context: OwnerMethodContext, input: Record<string, unknown>) {
      return devices.redeem(context, input)
    },

    async enrollmentIssue(context: OwnerMethodContext) {
      if (!options.appOrigin) throw new OwnerMethodError('REMOTE_UNAVAILABLE', true)
      requireLocalOwner(context)
      return devices.issue('owner-local')
    },
    async enrollmentStatus(context: OwnerMethodContext) {
      requireOwner(context)
      return { ...(await devices.status()), appOrigin: options.appOrigin ?? null }
    },
    async enrollmentCancel(context: OwnerMethodContext) {
      const owner = requireOwner(context)
      return devices.cancel(owner.transport.pairedDeviceId)
    },

    async resumeSession(token: string, transport: OwnerTransport) {
      if (
        transport.kind === 'relay' &&
        (!transport.pairedDeviceId || transport.e2eeVerified !== true)
      )
        return null
      if (!token || token.length > 4096 || !authDomain) return null
      try {
        const resumed = await authDomain.resume(token)
        if (transport.kind === 'relay' && resumed.deviceId !== transport.pairedDeviceId) return null
        return resumed
      } catch {
        return null
      }
    },

    async refreshSession(
      admission: {
        ownerId: string
        sessionId: string
        sessionToken?: string
        deviceId?: string
        connectionId?: string
      },
      transport: OwnerTransport,
    ) {
      const token = admission.sessionToken
      if (
        !token ||
        admission.ownerId !== dependencies.ownerId ||
        transport.kind !== 'relay' ||
        transport.e2eeVerified !== true ||
        !transport.pairedDeviceId ||
        transport.pairedDeviceId !== admission.deviceId ||
        !authDomain ||
        !dependencies.remote ||
        !admission.connectionId ||
        !(await authDomain.isDeviceAuthorized(transport.pairedDeviceId)) ||
        !(await dependencies.remote.listDevices()).some(
          (device) => device.id === transport.pairedDeviceId,
        )
      )
        throw new OwnerMethodError('UNAUTHORIZED')
      const renewed = await authDomain.renew(token)
      if (
        renewed.deviceId !== transport.pairedDeviceId ||
        !(await authDomain.isDeviceAuthorized(transport.pairedDeviceId)) ||
        !(await dependencies.remote.listDevices()).some(
          (device) => device.id === transport.pairedDeviceId,
        )
      )
        throw new OwnerMethodError('UNAUTHORIZED')
      const clientToken = await dependencies.remote.refreshPairedClientToken(
        admission.connectionId,
        transport.pairedDeviceId,
        renewed.expiresAt,
      )
      return {
        expiresAt: renewed.expiresAt,
        ...(clientToken ? { clientToken } : {}),
        deviceId: transport.pairedDeviceId,
      }
    },

    async sessionClose(context: OwnerMethodContext) {
      const owner = requireOwner(context)
      if (!owner.sessionToken || !authDomain) throw new OwnerMethodError('UNAUTHORIZED')
      await dependencies.closeTerminals?.(owner.ownerId, owner.transport.pairedDeviceId)
      return authDomain.logout(owner.sessionToken)
    },

    async remoteStatus(context: OwnerMethodContext) {
      requireLocalOwner(context)
      if (!dependencies.remote)
        return {
          configured: false,
          connected: false,
          relayUrl: options.remoteRelayUrl ?? null,
        }
      return {
        configured: Boolean(options.remoteRelayUrl),
        connected: dependencies.remote.isConnected(),
        relayUrl: options.remoteRelayUrl ?? null,
        ...(await dependencies.remote.trust.status()),
      }
    },

    async remoteDevices(context: OwnerMethodContext) {
      requireOwner(context)
      return devices.listDevices()
    },
    async remoteDeviceRevoke(context: OwnerMethodContext, input: Record<string, unknown>) {
      const owner = requireOwner(context)
      if (!safeId(input.deviceId)) throw new OwnerMethodError('INVALID_PARAMS')
      return devices.revokeDevice(input.deviceId, owner.transport.pairedDeviceId)
    },
    async remoteDevicesRevokeAll(context: OwnerMethodContext) {
      const owner = requireOwner(context)
      return devices.revokeAllDevices(owner.transport.pairedDeviceId)
    },

    async ownerSecurityStatus(context: OwnerMethodContext) {
      requireOwner(context)
      const registeredDevices = await devices.listDevices()
      return {
        appOrigin: options.appOrigin ?? null,
        initialized: true,
        devices: registeredDevices,
        currentDeviceId: context.transport.pairedDeviceId ?? null,
      }
    },
    localManagement: createLocalManagementServices(),
    isDeviceAuthorized: (deviceId: string) =>
      authDomain?.isDeviceAuthorized(deviceId) ?? Promise.resolve(false),
  }

  function createLocalManagementServices() {
    return {
      enrollmentIssue: () => devices.issue('cli'),
      listDevices: () => devices.listDevices(),
      revokeDevice(deviceId: string) {
        if (!safeId(deviceId)) throw new OwnerMethodError('INVALID_PARAMS')
        return devices.revokeDevice(deviceId)
      },
      revokeAllDevices: () => devices.revokeAllDevices(),
    }
  }
}

function requireLocalOwner(context: OwnerMethodContext) {
  requireOwner(context)
  if (context.transport.kind !== 'local') throw new OwnerMethodError('LOCAL_TRANSPORT_REQUIRED')
}
