import assert from 'node:assert/strict'
import test from 'node:test'
import { createCodexOperations } from './codex.js'
import { codexFixture, methodContext, workspaceFixture } from '../../test/quality-fixtures.js'

void test('context capacity stays unknown unless explicitly configured by the runtime', async () => {
  for (const [configured, expected] of [
    [undefined, null],
    [0, null],
    [128_000, 128_000],
  ] as const) {
    const operations = createCodexOperations({
      workspace: workspaceFixture(),
      codex: codexFixture({
        getReady: async () => ({
          request: async () => ({ config: { model_context_window: configured } }),
        }),
      }),
    })
    // oxlint-disable-next-line no-await-in-loop -- Exercise each configuration independently through the Owner use case.
    const result = await operations.configurationContextWindowRead(methodContext())
    assert.equal(result.modelContextWindow, expected)
    assert.equal(result.source, expected === null ? 'unavailable' : 'configured')
  }
})
