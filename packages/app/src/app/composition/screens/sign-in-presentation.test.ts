import { describe, expect, it } from 'vitest'
import { TelemetryErrorCode } from '@codex-web/telemetry/errors'
import { AppLocalError, AppLocalErrorCode } from '@/lib/errors/app-local-error'
import { canResumeConnection, presentSignInError, signInCopy } from './sign-in-presentation'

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
    expect(result.message).toContain('此链接已失效')
    expect(result.message).toContain('Already consumed.')
    expect(result.message).toContain('Create another link.')
  })

  it('keeps retry available when unstructured text cannot confirm a link is invalid', () => {
    const result = presentSignInError(new Error('Upstream request expired.'), 'Try again.', 'en')
    expect(result.retryable).toBe(true)
    expect(result.message).toContain('Upstream request expired.')
    expect(result.message).not.toContain('no longer valid')
  })

  it('does not turn a revoked session into a claim that the saved device was removed', () => {
    const result = presentSignInError(
      { code: TelemetryErrorCode.ownerAuthSessionRevoked, retryable: false },
      'Connection failed.',
      'en',
    )
    expect(result.message).toContain('session')
    expect(result.message).not.toContain('device')
  })

  it('uses neutral recovery for WebAuthn NotAllowedError', () => {
    const result = presentSignInError(
      new DOMException('Timed out.', 'NotAllowedError'),
      '',
      'zh-TW',
    )
    expect(result.message).toBe('验证未完成，你可以再试一次。')
    expect(result.message).not.toContain('取消')
  })

  it('localizes missing Passkey recovery without inventing an unauthenticated setup action', () => {
    const result = presentSignInError(
      new AppLocalError(AppLocalErrorCode.ownerAuthPasskeyRequired, 'No Passkey is registered.'),
      '',
      'zh-CN',
    )
    expect(result.message).toContain('已登录设备')
    expect(result.message).toContain('新的登录链接')
  })

  it('preserves unknown error text for safe React rendering', () => {
    const detail = '<script>alert("example")</script>'
    expect(presentSignInError(new Error(detail), 'Unable to connect.', 'en').message).toContain(
      detail,
    )
  })
})

describe('sign-in locale', () => {
  it('uses simplified Chinese for the zh language family and English otherwise', () => {
    expect(signInCopy('zh-TW').connect).toBe('打开 Codex Web')
    expect(signInCopy('ZH-cn').connect).toBe('打开 Codex Web')
    expect(signInCopy('fr-FR').connect).toBe('Open Codex Web')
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
