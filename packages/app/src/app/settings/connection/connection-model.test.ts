import { describe, expect, it } from 'vitest'
import {
  emptyConnectionSnapshot,
  formatDeviceDate,
  parseEnrollmentInvitation,
  parseRemoteConfigurationState,
  parseRemoteAddressHealth,
  remoteDeploymentMismatch,
} from './connection-model'

describe('connection model', () => {
  it('starts with an explicit empty safe state', () => {
    expect(emptyConnectionSnapshot()).toEqual({
      passkeyAvailable: false,
      appOrigin: null,
      currentDeviceId: null,
      devices: [],
    })
  })
  it('formats missing and malformed dates safely', () => {
    expect(formatDeviceDate(null)).toBe('Never')
    expect(formatDeviceDate('invalid')).toBe('Unknown')
  })
  it('accepts an identity-anchored enrollment invitation', () => {
    const invitation = {
      reference: 'enrollment-reference-1234',
      nodeId: 'A'.repeat(43),
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      appOrigin: 'https://codex.example',
    }
    expect(parseEnrollmentInvitation(invitation)).toEqual(invitation)
    expect(parseEnrollmentInvitation({ invitation })).toEqual(invitation)
    expect(() =>
      parseEnrollmentInvitation({ ...invitation, relayUrl: 'https://example.test' }),
    ).toThrow()
    expect(() => parseEnrollmentInvitation({ ...invitation, reference: 'short' })).toThrow()
  })

  it('preserves the distinction between saved and active remote configuration', () => {
    const saved = { appOrigin: 'https://new.example', relayUrl: 'wss://relay.example/ws' }
    const active = { appOrigin: 'https://old.example', relayUrl: 'wss://relay.example/ws' }
    expect(parseRemoteConfigurationState({ saved, active, restartRequired: true })).toEqual({
      saved,
      active,
      restartRequired: true,
    })
    expect(parseRemoteConfigurationState({ saved: null, active, restartRequired: true })).toEqual({
      saved: null,
      active,
      restartRequired: true,
    })
    expect(
      parseRemoteConfigurationState({ saved: null, active: null, restartRequired: false }),
    ).toEqual({
      saved: null,
      active: null,
      restartRequired: false,
    })
  })

  it('rejects malformed remote settings instead of displaying an unsafe configuration', () => {
    const valid = { appOrigin: 'https://app.example', relayUrl: 'wss://relay.example/ws' }
    for (const target of [
      { ...valid, appOrigin: 'http://app.example' },
      { ...valid, appOrigin: 'https://app.example/path' },
      { ...valid, appOrigin: 'https://user:password@app.example' },
      { ...valid, relayUrl: 'ws://relay.example/ws' },
      { ...valid, relayUrl: 'wss://user:password@relay.example/ws' },
      { ...valid, relayUrl: 'wss://relay.example/ws#route' },
      { ...valid, relayUrl: 'invalid' },
      { ...valid, token: 'unexpected' },
      { appOrigin: valid.appOrigin },
      undefined,
    ]) {
      expect(() =>
        parseRemoteConfigurationState({ saved: target, active: null, restartRequired: true }),
      ).toThrow()
    }
    expect(() =>
      parseRemoteConfigurationState({ saved: valid, active: valid, restartRequired: 'yes' }),
    ).toThrow()
    expect(() => parseRemoteConfigurationState({ saved: valid, restartRequired: false })).toThrow()
  })

  it('reports an App and Relay mismatch only for a successful current App descriptor', () => {
    const health = parseRemoteAddressHealth({
      target: 'app',
      url: 'https://app.example',
      status: 'healthy',
      message: 'Available',
      relayUrl: 'wss://relay.example/ws',
    })
    expect(remoteDeploymentMismatch(health, 'wss://relay.example/ws')).toBe(false)
    expect(remoteDeploymentMismatch(health, 'wss://other.example/ws')).toBe(true)
    expect(
      remoteDeploymentMismatch({ ...health, status: 'unavailable' }, 'wss://other.example/ws'),
    ).toBe(false)
    expect(remoteDeploymentMismatch(undefined, 'wss://other.example/ws')).toBe(false)
    expect(
      parseRemoteAddressHealth({
        target: 'app',
        url: 'invalid',
        status: 'unavailable',
        message: 'Enter an HTTPS App origin.',
      }).status,
    ).toBe('unavailable')
    expect(() =>
      parseRemoteAddressHealth({ ...health, relayUrl: 'ws://relay.example/ws' }),
    ).toThrow()
    expect(() => parseRemoteAddressHealth({ ...health, status: 'unknown' })).toThrow()
    expect(() =>
      parseRemoteAddressHealth({ ...health, url: 'https://user:password@app.example' }),
    ).toThrow()
  })
})
