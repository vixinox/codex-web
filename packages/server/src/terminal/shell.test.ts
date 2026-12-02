import assert from 'node:assert/strict'
import test from 'node:test'
import { findWindowsShell } from './shell.js'

void test('Windows shell discovery skips the WindowsApps PowerShell alias', async () => {
  const shell = await findWindowsShell(
    async (name) =>
      name === 'pwsh.exe'
        ? [
            'C:\\Users\\user\\AppData\\Local\\Microsoft\\WindowsApps\\pwsh.exe',
            'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
          ]
        : [],
    async (candidate) => candidate,
  )

  assert.deepEqual(shell, ['C:\\Program Files\\PowerShell\\7\\pwsh.exe', '-NoLogo'])
})

void test('Windows shell discovery preserves PowerShell executables bundled outside its app alias', async () => {
  const executable =
    'C:\\Program Files\\WindowsApps\\OpenAI.CodexRuntime\\dependencies\\native\\powershell\\pwsh.exe'
  const shell = await findWindowsShell(
    async (name) => (name === 'pwsh.exe' ? [executable] : []),
    async (candidate) => candidate,
  )

  assert.deepEqual(shell, [executable, '-NoLogo'])
})

void test('Windows shell discovery ignores aliases reached through canonical paths', async () => {
  const alias = 'C:\\Tools\\pwsh.exe'
  const systemPowerShell = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
  const shell = await findWindowsShell(
    async (name) => (name === 'pwsh.exe' ? [alias] : []),
    async () => 'C:\\Users\\user\\AppData\\Local\\Microsoft\\WindowsApps\\pwsh.exe',
    [systemPowerShell],
  )

  assert.deepEqual(shell, [systemPowerShell, '-NoLogo'])
})

void test('Windows shell discovery continues past inaccessible candidates and preserves PATH order', async () => {
  const shell = await findWindowsShell(
    async () => ['C:\\missing\\pwsh.exe', 'C:\\portable\\pwsh.exe', 'C:\\other\\pwsh.exe'],
    async (candidate) => (candidate.includes('missing') ? undefined : candidate),
    [],
  )

  assert.deepEqual(shell, ['C:\\portable\\pwsh.exe', '-NoLogo'])
})

void test('Windows shell discovery uses the fixed system fallback if PATH lookup fails', async () => {
  const systemPowerShell = 'D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
  const shell = await findWindowsShell(
    async () => {
      throw new Error('where.exe unavailable')
    },
    async () => undefined,
    ['D:\\Program Files\\PowerShell\\7\\pwsh.exe', systemPowerShell],
  )

  assert.deepEqual(shell, [systemPowerShell, '-NoLogo'])
})
