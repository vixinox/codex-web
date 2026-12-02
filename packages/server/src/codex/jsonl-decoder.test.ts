import assert from 'node:assert/strict'
import test from 'node:test'
import { JsonlDecoder, oversizedResponseId, PROVIDER_LINE_BYTES } from './jsonl-decoder.js'

void test('byte limits preserve UTF-8 split across chunks and reject only above the limit', () => {
  const lines: string[] = []
  const decoder = new JsonlDecoder(
    (line) => lines.push(line),
    () => {
      throw new Error('unexpected overflow')
    },
    4,
  )
  const input = Buffer.from('你好')
  decoder.push(input.subarray(0, 2))
  decoder.push(Buffer.concat([input.subarray(2, 3), Buffer.from('\n')]))
  decoder.push(Buffer.from('1234\n'))
  assert.deepEqual(lines, ['你', '1234'])
})

void test('an oversized response is discarded through newline while subsequent lines survive', () => {
  const ids: unknown[] = []
  const lines: string[] = []
  const decoder = new JsonlDecoder(
    (line) => lines.push(line),
    (head) => {
      ids.push(oversizedResponseId(head))
      return true
    },
    32,
  )
  decoder.push(Buffer.from('{"id":"answer","result":"' + 'x'.repeat(200)))
  decoder.push(Buffer.from('y'.repeat(200) + '"}\n{"ok":true}\n'))
  assert.deepEqual(ids, ['answer'])
  assert.deepEqual(lines, ['{"ok":true}'])
})

void test('unidentifiable or notification headers cannot be isolated as responses', () => {
  for (const head of [
    '{"method":"item/started","params":',
    '{"result":{},"id":1}',
    '{"id":1,"method":"request","params":',
  ]) {
    assert.equal(oversizedResponseId(head), undefined)
  }
  const lines: string[] = []
  const decoder = new JsonlDecoder(
    (line) => lines.push(line),
    () => false,
    16,
  )
  decoder.push(Buffer.from('x'.repeat(100_000)))
  decoder.push(Buffer.from('\n{"ok":true}\n'))
  assert.deepEqual(lines, [])
})

void test('production 128 MiB boundary handles an exact-size line and rejects the next byte', () => {
  let received = 0
  let oversized = 0
  const decoder = new JsonlDecoder(
    (line) => {
      received = Buffer.byteLength(line)
    },
    () => {
      oversized += 1
      return true
    },
  )
  const block = Buffer.alloc(1024 * 1024, 120)
  for (let i = 0; i < 128; i += 1) decoder.push(block)
  decoder.push(Buffer.from('\n'))
  assert.equal(received, PROVIDER_LINE_BYTES)
  for (let i = 0; i < 128; i += 1) decoder.push(block)
  decoder.push(Buffer.from('x'))
  assert.equal(oversized, 1)
})
