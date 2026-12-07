import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useRecoveryNotice } from './use-recovery-notice'

it('keeps one grace period across retries, hides after recovery, and immediately exposes terminal failure', async () => {
  vi.useFakeTimers()
  const hook = renderHook(
    ({ recovering, failed, attempt }) => {
      void attempt
      return useRecoveryNotice(recovering, failed)
    },
    { initialProps: { recovering: false, failed: false, attempt: 0 } },
  )
  try {
    hook.rerender({ recovering: true, failed: false, attempt: 1 })
    await act(async () => vi.advanceTimersByTimeAsync(2000))
    expect(hook.result.current).toBe(false)
    hook.rerender({ recovering: true, failed: false, attempt: 2 })
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(hook.result.current).toBe(true)
    hook.rerender({ recovering: false, failed: false, attempt: 0 })
    expect(hook.result.current).toBe(false)
    hook.rerender({ recovering: true, failed: false, attempt: 1 })
    expect(hook.result.current).toBe(false)
    hook.rerender({ recovering: false, failed: true, attempt: 0 })
    expect(hook.result.current).toBe(true)
  } finally {
    hook.unmount()
    vi.useRealTimers()
  }
})
