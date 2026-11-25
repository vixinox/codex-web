import assert from 'node:assert/strict'
import test from 'node:test'
import { ThreadLoading } from './thread-loading.js'
import type { CodexOwnerClient } from './owner-port.js'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { promise, resolve, reject }
}

test('concurrent loads share a resume and one cancelled waiter does not cancel the other', async () => {
  const resume = deferred<unknown>()
  let requests = 0
  const client = {
    request: () => {
      requests += 1
      return resume.promise
    },
  } as unknown as CodexOwnerClient
  const loading = new ThreadLoading(1000)
  const cancelled = new AbortController()
  const first = loading.ensure(client, 'thread', cancelled.signal)
  const second = loading.ensure(client, 'thread')
  cancelled.abort(new Error('caller left'))
  await assert.rejects(first, /caller left/)
  resume.resolve({})
  await second
  await loading.ensure(client, 'thread')
  assert.equal(requests, 1)
})

test('invalidating an in-flight resume prevents it from marking the Thread loaded', async () => {
  const resume = deferred<unknown>()
  const client = { request: () => resume.promise } as unknown as CodexOwnerClient
  const loading = new ThreadLoading(1000)
  const pending = loading.ensure(client, 'thread')
  loading.invalidate(client, 'thread')
  resume.resolve({})
  await assert.rejects(pending, /unloaded during resume/)
  let requests = 0
  ;(client as { request: () => Promise<unknown> }).request = async () => {
    requests += 1
    return {}
  }
  await loading.ensure(client, 'thread')
  assert.equal(requests, 1)
})

test('a hung shared resume expires and a later call can retry', async () => {
  let requests = 0
  const client = {
    request: (_method: string, _params: unknown, signal?: AbortSignal) => {
      requests += 1
      return new Promise((_resolve, reject) =>
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true }),
      )
    },
  } as unknown as CodexOwnerClient
  const loading = new ThreadLoading(5)
  await assert.rejects(loading.ensure(client, 'thread'), /timeout/i)
  ;(client as { request: () => Promise<unknown> }).request = async () => {
    requests += 1
    return {}
  }
  await loading.ensure(client, 'thread')
  assert.equal(requests, 2)
})
