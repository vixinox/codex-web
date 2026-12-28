import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

type CoverageCatalog = {
  threadItems: string[]
  threadRealtimeItems: string[]
  serverRequests: string[]
  serverNotifications: Record<string, string[]>
}

const coverage: CoverageCatalog = JSON.parse(
  readFileSync(new URL('./fixtures/conversation-schema-coverage.json', import.meta.url), 'utf8'),
)

const notificationGroups = [
  'Conversation error/status',
  'Turn / hooks',
  'Item lifecycle / output',
  'Review / model / guardrail',
  'MCP runtime',
  'Thread realtime/audio',
  'Account/runtime/workspace',
  'Runtime notices',
]

void test('reviewed Conversation coverage catalog has unique union members', () => {
  assert.deepEqual(
    Object.keys(coverage.serverNotifications).toSorted(),
    notificationGroups.toSorted(),
  )

  for (const [name, members] of [
    ['ThreadItem', coverage.threadItems],
    ['ThreadRealtimeItem', coverage.threadRealtimeItems],
    ['ServerRequest', coverage.serverRequests],
    ['ServerNotification', Object.values(coverage.serverNotifications).flat()],
  ] as const) {
    assert.equal(new Set(members).size, members.length, `Duplicate ${name} catalog entry`)
    assert.ok(
      members.every((member) => member.length > 0),
      `Empty ${name} catalog entry`,
    )
  }
})
