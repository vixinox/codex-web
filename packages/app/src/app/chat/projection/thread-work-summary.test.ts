import { describe, expect, it } from 'vitest'

import { getTurnWorkLabel } from './thread-work-summary'
import type { ChatTurnPresentation } from '@/app/chat/model/types'

function turn(overrides: Partial<ChatTurnPresentation>): ChatTurnPresentation {
  return { id: 'turn-1', status: 'inProgress', blocks: [], ...overrides }
}

describe('getTurnWorkLabel', () => {
  it('shows a running work timer for an empty turn', () => {
    expect(getTurnWorkLabel(turn({ startedAt: 1_000 }), 3_500)).toMatch(/03s$/)
  })

  it('never reports negative elapsed time', () => {
    expect(getTurnWorkLabel(turn({ startedAt: 3_500 }), 1_000)).toMatch(/00s$/)
  })

  it('prioritizes compacting while a compact item is running', () => {
    const label = getTurnWorkLabel(
      turn({
        startedAt: 1_000,
        blocks: [
          {
            id: 'compact-1',
            type: 'article',
            kind: 'context-compaction',
            title: 'Context compacting',
            status: 'running',
          },
        ],
      }),
      3_500,
    )
    expect(label).toBe(getTurnWorkLabel(turn({ startedAt: 1_000 }), 3_500, true))
    expect(label).not.toBe(getTurnWorkLabel(turn({ startedAt: 1_000 }), 3_500))
  })

  it('uses terminal duration for completed and interrupted turns', () => {
    expect(getTurnWorkLabel(turn({ status: 'completed', durationMs: 61_000 }), 0)).toMatch(/1m01s$/)
    expect(getTurnWorkLabel(turn({ status: 'interrupted', durationMs: 2_000 }), 0)).toMatch(/02s$/)
  })
})
