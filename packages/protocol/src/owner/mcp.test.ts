import assert from 'node:assert/strict'
import test from 'node:test'
import { isConversationChange } from './conversation.js'

void test('validates explicit MCP activity details and rejects arbitrary runtime objects', () => {
  const activity = {
    id: 'call',
    turnId: 'turn',
    kind: 'mcpToolCall',
    status: 'completed',
    mcp: {
      server: 'docs',
      tool: 'lookup',
      arguments: { query: 'contracts' },
      result: { content: [{ type: 'text', text: 'Found' }], structuredContent: { count: 1 } },
    },
  }
  const change = {
    type: 'activity.upserted',
    identity: { sourceId: 'codex', sourceEventId: '1', receivedAt: '2026-01-01T00:00:00Z' },
    activity,
  }
  assert.equal(isConversationChange(change), true)
  for (const mcp of [
    { ...activity.mcp, raw: {} },
    { ...activity.mcp, result: { content: 'invalid' } },
    { error: { message: 5 } },
    { arguments: Number.NaN },
  ]) {
    assert.equal(isConversationChange({ ...change, activity: { ...activity, mcp } }), false)
  }
  assert.equal(
    isConversationChange({
      ...change,
      activity: { ...activity, status: 'inProgress', mcp: { progress: 'Reading' } },
    }),
    true,
  )
  assert.equal(
    isConversationChange({
      ...change,
      activity: {
        ...activity,
        mcp: {
          arguments: JSON.parse('{"__proto__":{},"constructor":"business value","":"empty key"}'),
        },
      },
    }),
    true,
  )
})
