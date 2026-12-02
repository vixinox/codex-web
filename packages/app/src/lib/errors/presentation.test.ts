import { describe, expect, it } from 'vitest'
import { TelemetryErrorCode } from '@codex-web/telemetry/errors'
import { presentPublicError } from './presentation'

describe('Owner error presentation', () => {
  const fallback = presentPublicError(null, 'en')
  it('rejects unapproved enrollment interpolation and malformed DTOs', () => {
    const valid = presentPublicError(
      {
        code: TelemetryErrorCode.ownerEnrollmentTicketInvalid,
        params: { reason: 'expired' },
        retryable: false,
      },
      'en',
    )
    expect(valid).not.toBe(fallback)
    const invalid = presentPublicError(
      {
        code: TelemetryErrorCode.ownerEnrollmentTicketInvalid,
        params: { reason: '/private/path', arbitrary: 'secret' },
        retryable: false,
      },
      'en',
    )
    expect(invalid).toBe(fallback)
    expect(invalid).not.toContain('/private/path')
    expect(invalid).not.toContain('secret')
    expect(
      presentPublicError(
        {
          code: 'owner.future.feature-paused',
          retryable: true,
          message: 'Safe fallback.',
          extra: true,
        },
        'en',
      ),
    ).toBe(fallback)
  })
  it('preserves supplied diagnostic text without exposing an unknown code', () => {
    const code = 'owner.future.feature-paused'
    expect(presentPublicError({ code, retryable: true, message: 'token=synthetic' }, 'en')).toBe(
      'token=synthetic',
    )
    expect(presentPublicError({ code, retryable: true }, 'en')).toBe(fallback)
    expect(fallback).not.toContain(code)
    const known = presentPublicError(
      {
        code: TelemetryErrorCode.ownerAuthUnauthorized,
        retryable: false,
        message: 'Server controlled text',
      },
      'en',
    )
    expect(known).toContain('Server controlled text')
    const diagnostic = presentPublicError(
      {
        code: 'owner.runtime.unavailable',
        retryable: true,
        message: 'token=synthetic',
        details: 'C:/synthetic/path',
      },
      'en',
    )
    expect(diagnostic).toContain('token=synthetic')
    expect(diagnostic).toContain('C:/synthetic/path')
  })
})
