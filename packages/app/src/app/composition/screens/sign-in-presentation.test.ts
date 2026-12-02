import { describe, expect, it } from 'vitest'
import { TelemetryErrorCode } from '@codex-web/telemetry/errors'
import { canResumeConnection, presentSignInError } from './sign-in-presentation'

describe('sign-in error recovery', () => {
  it('directs confirmed invalid links to a new link and preserves server details', () => {
    const result = presentSignInError(
      {
        publicError: {
          code: TelemetryErrorCode.ownerEnrollmentTicketInvalid,
          retryable: false,
          message: 'Already consumed.',
          details: 'Create another link.',
        },
      },
      'Unable to sign in.',
      'zh-CN',
    )
    expect(result.retryable).toBe(false)
    expect(result.message).toContain('Already consumed.')
    expect(result.message).toContain('Create another link.')
  })

  it('keeps retry available when unstructured text cannot confirm a link is invalid', () => {
    const result = presentSignInError(new Error('Upstream request expired.'), 'Try again.', 'en')
    expect(result.retryable).toBe(true)
    expect(result.message).toContain('Upstream request expired.')
  })

  it('preserves unknown error text', () => {
    const detail = '<script>alert("example")</script>'
    expect(presentSignInError(new Error(detail), 'Unable to connect.', 'en').message).toContain(
      detail,
    )
  })
})

describe('saved connection entry eligibility', () => {
  const profile = {
    id: 'test-profile',
    label: '',
    paired: true,
    hasSession: true,
    sessionExpiresAt: '2026-11-25T12:00:00Z',
    createdAt: '',
    lastConnectedAt: null,
  }
  const now = Date.parse('2026-11-25T11:00:00Z')
  it('offers session entry only for a registered connection with an unexpired session', () => {
    expect(canResumeConnection(profile, now)).toBe(true)
    expect(canResumeConnection(profile, Date.parse(profile.sessionExpiresAt))).toBe(false)
    expect(canResumeConnection({ ...profile, paired: false }, now)).toBe(false)
    expect(canResumeConnection({ ...profile, hasSession: false }, now)).toBe(false)
    expect(canResumeConnection({ ...profile, sessionExpiresAt: null }, now)).toBe(false)
    expect(canResumeConnection({ ...profile, sessionExpiresAt: 'invalid' }, now)).toBe(false)
  })
})
