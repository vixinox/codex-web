export type RemoteDevice = {
  id: string
  createdAt: string
  lastSeenAt: string | null
}

export type ConnectionSnapshot = {
  passkeyAvailable: boolean
  appOrigin: string | null
  currentDeviceId: string | null
  devices: RemoteDevice[]
}

export type EnrollmentInvitation = {
  reference: string
  nodeId: string
  expiresAt: string
  appOrigin: string
}

export type RemoteConfiguration = {
  appOrigin: string
  relayUrl: string
}

export type RemoteConfigurationState = {
  saved: RemoteConfiguration | null
  active: RemoteConfiguration | null
  restartRequired: boolean
}

export type RemoteAddressTarget = 'app' | 'relay'
export type RemoteAddressHealth = {
  target: RemoteAddressTarget
  url: string
  status: 'healthy' | 'unavailable'
  message: string
  relayUrl?: string
}

export function parseRemoteAddressHealth(value: unknown): RemoteAddressHealth {
  if (
    !isRecord(value) ||
    Object.keys(value).some(
      (key) => !['target', 'url', 'status', 'message', 'relayUrl'].includes(key),
    ) ||
    (value.target !== 'app' && value.target !== 'relay') ||
    (value.status !== 'healthy' && value.status !== 'unavailable') ||
    typeof value.url !== 'string' ||
    typeof value.message !== 'string' ||
    (value.relayUrl !== undefined && typeof value.relayUrl !== 'string')
  )
    throw new Error('Invalid remote address health response')
  const target = value.target
  if (value.status === 'healthy') {
    const url = new URL(value.url)
    if (
      url.protocol !== (target === 'app' ? 'https:' : 'wss:') ||
      url.username ||
      url.password ||
      url.hash ||
      (target === 'app' && (url.pathname !== '/' || url.search))
    )
      throw new Error('Invalid remote address health response')
  }
  if (value.relayUrl !== undefined) {
    const relay = new URL(value.relayUrl)
    if (relay.protocol !== 'wss:' || relay.username || relay.password || relay.hash)
      throw new Error('Invalid remote address health response')
  }
  return {
    target,
    url: value.url,
    status: value.status,
    message: value.message,
    ...(typeof value.relayUrl === 'string' ? { relayUrl: value.relayUrl } : {}),
  }
}

export function remoteDeploymentMismatch(
  health: RemoteAddressHealth | undefined,
  relayUrl: string,
) {
  if (health?.target !== 'app' || health.status !== 'healthy' || !health.relayUrl) return false
  try {
    return new URL(health.relayUrl).toString() !== new URL(relayUrl.trim()).toString()
  } catch {
    return false
  }
}

export function parseRemoteConfigurationState(value: unknown): RemoteConfigurationState {
  if (
    !isRecord(value) ||
    Object.keys(value).some((key) => !['saved', 'active', 'restartRequired'].includes(key)) ||
    typeof value.restartRequired !== 'boolean'
  )
    throw new Error('Invalid remote configuration response')
  return {
    saved: parseRemoteConfiguration(value.saved),
    active: parseRemoteConfiguration(value.active),
    restartRequired: value.restartRequired,
  }
}

function parseRemoteConfiguration(value: unknown): RemoteConfiguration | null {
  if (value === null) return null
  if (
    !isRecord(value) ||
    Object.keys(value).some((key) => !['appOrigin', 'relayUrl'].includes(key)) ||
    typeof value.appOrigin !== 'string' ||
    typeof value.relayUrl !== 'string'
  )
    throw new Error('Invalid remote configuration response')
  const app = new URL(value.appOrigin)
  const relay = new URL(value.relayUrl)
  if (
    app.protocol !== 'https:' ||
    app.origin !== value.appOrigin ||
    app.username ||
    app.password ||
    relay.protocol !== 'wss:' ||
    relay.username ||
    relay.password ||
    relay.hash
  )
    throw new Error('Invalid remote configuration response')
  return { appOrigin: value.appOrigin, relayUrl: value.relayUrl }
}

export function parseEnrollmentInvitation(value: unknown): EnrollmentInvitation {
  const source = isRecord(value) && 'invitation' in value ? value.invitation : value
  if (!isRecord(source)) throw new Error('Invalid enrollment invitation response')
  const invitation = source
  if (
    Object.keys(invitation).some(
      (key) =>
        !['reference', 'nodeId', 'expiresAt', 'appOrigin', 'active', 'consumed', 'issuer'].includes(
          key,
        ),
    ) ||
    typeof invitation.reference !== 'string' ||
    !/^[A-Za-z0-9_-]{16,256}$/u.test(invitation.reference) ||
    typeof invitation.nodeId !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/u.test(invitation.nodeId) ||
    typeof invitation.expiresAt !== 'string' ||
    typeof invitation.appOrigin !== 'string' ||
    !Number.isFinite(Date.parse(invitation.expiresAt))
  )
    throw new Error('Invalid enrollment invitation response')
  return {
    reference: invitation.reference,
    nodeId: invitation.nodeId,
    expiresAt: invitation.expiresAt,
    appOrigin: invitation.appOrigin,
  }
}

export type ConnectionClient = {
  testRemoteAddress(target: RemoteAddressTarget, url: string): Promise<RemoteAddressHealth>
  getRemoteConfiguration(): Promise<RemoteConfigurationState>
  saveRemoteConfiguration(
    configuration: RemoteConfiguration | null,
  ): Promise<RemoteConfigurationState>
  getSnapshot(): Promise<ConnectionSnapshot>
  registerPasskey(): Promise<void>
  revokeDevice(deviceId: string): Promise<void>
  revokeAllDevices(): Promise<void>
  issueEnrollment(): Promise<EnrollmentInvitation>
  getEnrollmentStatus(): Promise<EnrollmentInvitation | null>
  cancelEnrollment(): Promise<boolean>
}

export function emptyConnectionSnapshot(): ConnectionSnapshot {
  return {
    passkeyAvailable: false,
    appOrigin: null,
    currentDeviceId: null,
    devices: [],
  }
}

export function formatDeviceDate(value: string | null) {
  if (!value) return 'Never'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
