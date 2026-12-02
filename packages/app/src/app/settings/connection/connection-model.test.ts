import { describe, expect, it } from 'vitest'
import {
  emptyConnectionSnapshot,
  formatDeviceDate,
  parseEnrollmentInvitation,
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
})
