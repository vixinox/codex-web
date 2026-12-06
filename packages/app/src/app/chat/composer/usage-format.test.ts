import { describe, expect, it } from 'vitest'

import { contextUsagePercent, formatContextUsage, formatTokenTotals } from './logic/usage-format'
import type { ChatTokenUsage } from '../model/types'

const usage = (lastTokens: number, totalTokens = 0): ChatTokenUsage => ({
  modelContextWindow: 1000,
  last: { inputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, totalTokens: lastTokens },
  total: { inputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, totalTokens: totalTokens },
})

describe('composer usage display', () => {
  it('reports unavailable instead of a fabricated percentage without a context window', () => {
    expect(contextUsagePercent(usage(500), undefined)).toBeNull()
    expect(contextUsagePercent(usage(500), 0)).toBeNull()
  })

  it('uses the current context tokens for both the percentage and token count', () => {
    expect(contextUsagePercent(usage(250, 900), 1000)).toBe(25)
    expect(formatContextUsage(usage(250, 900), 1000)).toMatch(/25%.*75%/)
    expect(formatTokenTotals(usage(250, 900), 1000)).toMatch(/250.*1k/)
  })

  it('clamps the used percentage to the 0-100 display range', () => {
    expect(contextUsagePercent(usage(5000), 1000)).toBe(100)
    expect(contextUsagePercent(usage(0), 1000)).toBe(0)
  })

  it('keeps missing Thread usage unknown even when a capacity is configured', () => {
    expect(contextUsagePercent(undefined, 256_000)).toBeNull()
    expect(contextUsagePercent(usage(0), 256_000)).toBe(0)
  })
})
