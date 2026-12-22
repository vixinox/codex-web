import type { ConnectionClient, ConnectionSnapshot } from './connection-model'
import {
  parseEnrollmentInvitation,
  parseRemoteConfigurationState,
  parseRemoteAddressHealth,
} from './connection-model'

type OwnerRpc = {
  request<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>
}

function snapshot(value: unknown): ConnectionSnapshot {
  if (!isRecord(value)) throw new Error('Invalid owner security response')
  const body = value
  const devices = Array.isArray(body.devices)
    ? body.devices.flatMap((deviceValue) => {
        if (!isRecord(deviceValue)) return []
        const device = deviceValue
        if (typeof device.id !== 'string' || typeof device.createdAt !== 'string') return []
        if (!(device.lastSeenAt === null || typeof device.lastSeenAt === 'string')) return []
        return [{ id: device.id, createdAt: device.createdAt, lastSeenAt: device.lastSeenAt }]
      })
    : []
  return {
    appOrigin: typeof body.appOrigin === 'string' ? body.appOrigin : null,
    currentDeviceId: typeof body.currentDeviceId === 'string' ? body.currentDeviceId : null,
    devices,
  }
}

export function createConnectionClient(rpc: OwnerRpc): ConnectionClient {
  return {
    async testRemoteAddress(target, url) {
      const result = parseRemoteAddressHealth(
        await rpc.request('owner.remote.configuration.test', { target, url }),
      )
      if (result.target !== target || result.url !== url)
        throw new Error('Remote address health response does not match the requested address')
      return result
    },
    async getRemoteConfiguration() {
      return parseRemoteConfigurationState(await rpc.request('owner.remote.configuration.read'))
    },
    async saveRemoteConfiguration(configuration) {
      return parseRemoteConfigurationState(
        await rpc.request('owner.remote.configuration.write', { configuration }),
      )
    },
    async getSnapshot() {
      const value = snapshot(await rpc.request('owner.security.status'))
      return value
    },
    async revokeDevice(deviceId) {
      await rpc.request('remote.devices.revoke', { deviceId })
    },
    async revokeAllDevices() {
      await rpc.request('remote.devices.revokeAll')
    },
    async issueEnrollment() {
      const value = await rpc.request('owner.enrollment.issue')
      return parseEnrollmentInvitation(value)
    },
    async getEnrollmentStatus() {
      const status = await rpc.request('owner.enrollment.status')
      if (!isRecord(status)) throw new Error('Invalid enrollment status')
      if (status.active === false) return null
      if (status.active === true) return parseEnrollmentInvitation(status)
      throw new Error('Invalid enrollment status')
    },
    async cancelEnrollment() {
      const value = await rpc.request('owner.enrollment.cancel')
      if (!isRecord(value) || typeof value.cancelled !== 'boolean')
        throw new Error('Invalid enrollment cancellation response')
      return value.cancelled
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
