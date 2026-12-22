import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

void test('logs the missing installed Codex executable before exiting', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'codex-web-db-start-'))
  const codexHome = join(dataRoot, 'codex-home')
  const emptyPath = join(dataRoot, 'empty-path')
  mkdirSync(codexHome)
  mkdirSync(emptyPath)
  const tsxCli = resolve('node_modules/tsx/dist/cli.mjs')
  const stderr: Buffer[] = []
  const stdout: Buffer[] = []

  try {
    const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolveResult, reject) => {
        const child = spawn(process.execPath, [tsxCli, 'src/owner/server.ts'], {
          env: {
            ...process.env,
            NODE_ENV: 'test',
            CODEX_HOME: codexHome,
            PATH: emptyPath,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        })

        child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
        child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
        child.on('error', reject)

        const timer = setTimeout(() => {
          child.kill()
          reject(new Error('server startup process stayed alive after Codex discovery failure'))
        }, 5_000)

        child.on('exit', (code, signal) => {
          clearTimeout(timer)
          resolveResult({ code, signal })
        })
      },
    )

    const output = `${Buffer.concat(stderr).toString('utf8')}\n${Buffer.concat(stdout).toString('utf8')}`
    assert.equal(result.code, 1)
    assert.equal(result.signal, null)
    assert.match(output, /owner\.server\.startup-failed/u)
    assert.match(output, /Codex executable was not found on PATH/u)
    assert.doesNotMatch(output, /codex-web-db-start-/u)
    assert.doesNotMatch(output, /Fastify listening at/u)
  } finally {
    rmSync(dataRoot, { recursive: true, force: true })
  }
})
