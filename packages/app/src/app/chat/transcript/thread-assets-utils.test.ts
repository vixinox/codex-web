import { describe, expect, it } from 'vitest'
import type { ChatTurnPresentation } from '../model/types'
import { hasAssistantText, visibleTurnContent } from './thread-assets-utils'

function turn(overrides: Partial<ChatTurnPresentation>): ChatTurnPresentation {
  return { id: 'turn-1', status: 'inProgress', blocks: [], ...overrides }
}

describe('visibleTurnContent', () => {
  it('recognizes assistant output independently from visible Markdown blocks', () => {
    expect(hasAssistantText(turn({ blocks: [] }))).toBe(false)
    expect(
      hasAssistantText(
        turn({ blocks: [{ id: 'assistant-1', type: 'assistant', text: '**open' }] }),
      ),
    ).toBe(true)
  })

  it('keeps an incomplete Markdown tail visible while streaming', () => {
    const result = visibleTurnContent(
      turn({ blocks: [{ id: 'assistant-1', type: 'assistant', text: '**unfinished' }] }),
      undefined,
      undefined,
    )
    expect(result.hasContent).toBe(true)
    expect(result.trailingAssistantId).toBe('assistant-1')
  })

  it('keeps the assistant reply after resolved questionnaire summaries while streaming', () => {
    const result = visibleTurnContent(
      turn({
        questionnaire: {
          requestId: 'question-1',
          status: 'resolved',
          questionCount: 1,
          questions: [],
        },
        blocks: [{ id: 'assistant-1', type: 'assistant', text: 'The answer.' }],
      }),
      undefined,
      undefined,
    )

    expect(result.trailingAssistantId).toBe('assistant-1')
  })
})
