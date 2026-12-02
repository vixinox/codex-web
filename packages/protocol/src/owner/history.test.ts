import assert from 'node:assert/strict'
import test from 'node:test'
import { isThreadHistoryState, isThreadHistoryItemsPage } from './history.js'

void test('history metadata rejects duplicate identity and false directory completion', () => {
  const turn = {
    id: 'turn',
    status: 'completed',
    userText: 'input',
    assistantText: 'answer',
    hasUserInput: true,
  }
  const state = {
    mode: 'paginated',
    turns: [turn],
    nextCursor: null,
    complete: true,
    loadedTurnIds: [],
  }
  assert.equal(isThreadHistoryState(state), true)
  assert.equal(isThreadHistoryState({ ...state, complete: false }), false)
  assert.equal(isThreadHistoryState({ ...state, turns: [turn, turn] }), false)
})

void test('item fragments cannot smuggle content from a different Turn', () => {
  const fragment = { turns: {}, messages: {}, activities: {}, interactions: {}, agentLinks: {} }
  const page = {
    threadId: 'thread',
    turnId: 'turn',
    fragment,
    nextCursor: null,
    watermark: { epoch: 'epoch', sequence: 1 },
  }
  assert.equal(isThreadHistoryItemsPage(page), true)
  assert.equal(
    isThreadHistoryItemsPage({
      ...page,
      fragment: {
        ...fragment,
        messages: {
          message: { id: 'message', turnId: 'other', role: 'user', status: 'completed', parts: [] },
        },
      },
    }),
    false,
  )
})
