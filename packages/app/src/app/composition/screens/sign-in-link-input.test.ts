import { describe, expect, it, vi } from 'vitest'
import { buildEnrollmentUrl } from '@codex-web/protocol/relay/crypto'
import { signInLinkTarget, startSignInCamera, type SignInCameraSource } from './sign-in-link-input'

const origin = 'https://app.test'
const link = buildEnrollmentUrl(
  origin,
  'BwcHBwcHBwcHBwcHBwcHBwcH',
  'CAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg',
  'connection',
)

describe('sign-in link input boundary', () => {
  it('keeps the invitation and destination in an in-app route after trimming', () => {
    const url = new URL(link)
    expect(signInLinkTarget(` \n${link}\t `, origin)).toBe(`${url.pathname}${url.hash}`)
    expect(signInLinkTarget(link.replace('&next=connection', ''), origin)).toBe(
      `${url.pathname}${url.hash.replace('&next=connection', '')}`,
    )
  })

  it('rejects unrelated QR content, cross-origin and malformed invitations', () => {
    for (const input of [
      '',
      'hello',
      '/app/enroll',
      'javascript:alert(1)',
      link.replace(origin, 'https://other.test'),
      link.replace(origin, 'https://user:password@app.test'),
      link.replace('/app/enroll', '/login'),
      link.replace('#', '?'),
      `${link}&ref=duplicate`,
    ])
      expect(signInLinkTarget(input, origin)).toBeNull()
  })
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function cameraFixture() {
  let onValue: (value: string) => void = () => {
    throw new Error('Camera has not started')
  }
  const controls = { stop: vi.fn() }
  const source: SignInCameraSource = {
    stop: vi.fn(),
    start: vi.fn((callback: (value: string) => void) => {
      onValue = callback
      return Promise.resolve(controls)
    }),
  }
  const onAccepted = vi.fn()
  const onError = vi.fn()
  const onReady = vi.fn()
  return { source, controls, onAccepted, onError, onReady, emit: (value: string) => onValue(value) }
}

describe('sign-in camera lifecycle', () => {
  it('stops acquisition and decoding after the first result and ignores duplicate results', async () => {
    const fixture = cameraFixture()
    const camera = startSignInCamera({
      acquire: () => Promise.resolve(fixture.source),
      onValue: fixture.onAccepted,
      onError: fixture.onError,
      onReady: fixture.onReady,
    })
    try {
      await camera.started
      fixture.emit(link)
      fixture.emit('another result')
      expect(fixture.onAccepted.mock.calls).toEqual([[link]])
      expect(fixture.source.stop).toHaveBeenCalledOnce()
      expect(fixture.controls.stop).toHaveBeenCalledOnce()
    } finally {
      camera.stop()
    }
  })

  it('releases a permission result arriving after cancellation without starting decoding', async () => {
    const fixture = cameraFixture()
    const acquisition = deferred<SignInCameraSource>()
    const camera = startSignInCamera({
      acquire: () => acquisition.promise,
      onValue: fixture.onAccepted,
      onError: fixture.onError,
      onReady: fixture.onReady,
    })
    try {
      camera.stop()
      acquisition.resolve(fixture.source)
      await camera.started
      expect(fixture.source.stop).toHaveBeenCalledOnce()
      expect(fixture.source.start).not.toHaveBeenCalled()
      expect(fixture.onAccepted).not.toHaveBeenCalled()
      expect(fixture.onReady).not.toHaveBeenCalled()
    } finally {
      camera.stop()
    }
  })

  it('stops late decoder controls and ignores results when cancelled during startup', async () => {
    const fixture = cameraFixture()
    const startup = deferred<{ stop: () => void }>()
    const starting = deferred<void>()
    let emit: (value: string) => void = () => {
      throw new Error('Camera has not started')
    }
    const source: SignInCameraSource = {
      stop: vi.fn(),
      start: (onValue) => {
        emit = onValue
        starting.resolve()
        return startup.promise
      },
    }
    const camera = startSignInCamera({
      acquire: () => Promise.resolve(source),
      onValue: fixture.onAccepted,
      onError: fixture.onError,
      onReady: fixture.onReady,
    })
    try {
      await starting.promise
      camera.stop()
      emit(link)
      startup.resolve(fixture.controls)
      await camera.started
      expect(source.stop).toHaveBeenCalledOnce()
      expect(fixture.controls.stop).toHaveBeenCalledOnce()
      expect(fixture.onAccepted).not.toHaveBeenCalled()
      expect(fixture.onReady).not.toHaveBeenCalled()
    } finally {
      camera.stop()
    }
  })

  it('releases the camera on decoder startup failure', async () => {
    const fixture = cameraFixture()
    const failure = new Error('Video playback failed')
    const source: SignInCameraSource = { stop: vi.fn(), start: () => Promise.reject(failure) }
    const camera = startSignInCamera({
      acquire: () => Promise.resolve(source),
      onValue: fixture.onAccepted,
      onError: fixture.onError,
      onReady: fixture.onReady,
    })
    try {
      await camera.started
      expect(source.stop).toHaveBeenCalledOnce()
      expect(fixture.onError.mock.calls).toEqual([[failure]])
      expect(fixture.onReady).not.toHaveBeenCalled()
    } finally {
      camera.stop()
    }
  })
})
