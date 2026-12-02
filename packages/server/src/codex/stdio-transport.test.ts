import assert from 'node:assert/strict'
import test from 'node:test'
import { CodexStdioTransport } from './stdio-transport.js'
import { CodexRpcClient } from './rpc-client.js'

function exited(pid: number) {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    if (
      (error && typeof error === 'object' && 'code' in error ? error.code : undefined) === 'ESRCH'
    )
      return true
    throw error
  }
}

void test('stop is idempotent and awaits an EOF-cooperating process', async (context) => {
  const transport = new CodexStdioTransport({
    executable: process.execPath,
    args: [
      '-e',
      `process.stdin.resume();process.stdin.on('end',()=>process.exit(0));console.log(JSON.stringify({pid:process.pid}))`,
    ],
  })
  context.after(() => transport.stop())
  const pid = await new Promise<number>((resolve) =>
    transport.onMessage((message) => {
      assert.equal(typeof message.pid, 'number')
      if (typeof message.pid !== 'number') throw new Error('Expected pid')
      resolve(message.pid)
    }),
  )
  const first = transport.stop()
  assert.equal(first, transport.stop())
  await first
  assert.equal(exited(pid), true)
})

void test('stop removes descendants even when their launcher exits on EOF', async (context) => {
  const script = `const {spawn}=require('node:child_process');const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});process.stdin.resume();process.stdin.on('end',()=>process.exit(0));console.log(JSON.stringify({pid:process.pid,child:child.pid}));`
  const transport = new CodexStdioTransport(
    { executable: process.execPath, args: ['-e', script] },
    { graceMs: 100, forceMs: 1000 },
  )
  context.after(() => transport.stop())
  const pids = await new Promise<{ pid: number; child: number }>((resolve) =>
    transport.onMessage((message) => {
      if (typeof message.pid !== 'number' || typeof message.child !== 'number')
        throw new Error('Expected process ids')
      resolve({ pid: message.pid, child: message.child })
    }),
  )
  await transport.stop()
  assert.equal(exited(pids.pid), true)
  assert.equal(exited(pids.child), true)
})

void test('stop force-kills a process that ignores stdin EOF', async (context) => {
  const transport = new CodexStdioTransport(
    {
      executable: process.execPath,
      args: [
        '-e',
        `process.stdin.resume();setInterval(()=>{},1000);console.log(JSON.stringify({pid:process.pid}))`,
      ],
    },
    { graceMs: 10, forceMs: 1000 },
  )
  context.after(() => transport.stop())
  const pid = await new Promise<number>((resolve) =>
    transport.onMessage((message) => {
      assert.equal(typeof message.pid, 'number')
      if (typeof message.pid !== 'number') throw new Error('Expected pid')
      resolve(message.pid)
    }),
  )
  await transport.stop()
  assert.equal(exited(pid), true)
})

void test('oversized response fails only its RPC while the next response is delivered', async (context) => {
  const script = `require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);console.log(JSON.stringify({id:m.id,result:m.method==='large'?'x'.repeat(500):'ok'}))});`
  const transport = new CodexStdioTransport(
    { executable: process.execPath, args: ['-e', script] },
    { lineLimitBytes: 128 },
  )
  const client = new CodexRpcClient(transport)
  context.after(() => client.stop())
  await assert.rejects(client.request('large'), /exceeds/)
  assert.equal(await client.request('small'), 'ok')
})

void test('oversized notifications and server requests close the session and reject pending calls', async (context) => {
  for (const frame of [
    { method: 'item/started', params: { delta: 'x'.repeat(500) } },
    { id: 'server', method: 'request', params: { data: 'x'.repeat(500) } },
  ]) {
    const script = `process.stdin.resume();process.stdin.once('data',()=>console.log(${JSON.stringify(JSON.stringify(frame))}));`
    const transport = new CodexStdioTransport(
      { executable: process.execPath, args: ['-e', script] },
      { lineLimitBytes: 128, graceMs: 10 },
    )
    const client = new CodexRpcClient(transport)
    context.after(() => client.stop())
    // oxlint-disable-next-line no-await-in-loop -- Finish and close each subprocess framing probe before starting the next one.
    await assert.rejects(client.request('waiting'), /frame exceeds/)
    // oxlint-disable-next-line no-await-in-loop -- Finish and close each subprocess framing probe before starting the next one.
    await client.stop()
  }
})

void test('spawn failure rejects initialization and stop without leaking a pending process', async () => {
  const transport = new CodexStdioTransport({
    executable: 'codex-fixture-executable-does-not-exist',
    args: [],
  })
  const client = new CodexRpcClient(transport)
  await assert.rejects(client.initialize())
  await client.stop()
})
