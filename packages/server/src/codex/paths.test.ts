import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import { resolveCodexHome, resolveCodexPaths, resolveWebDataRoot } from './paths.js'

void test('resolves the default Codex Home without creating it', () => {
  const userHome = join(tmpdir(), 'codex-default-home')
  const root = mkdtempSync(join(tmpdir(), 'codex-default-path-'))
  const executable = installFakeExecutable(root)
  try {
    const paths = resolveCodexPaths({ PATH: executable.directory }, userHome)
    assert.equal(paths.codexHome, join(userHome, '.codex'))
    assert.equal(paths.webDataRoot, join(userHome, '.codex-web'))
    assert.equal(Object.isFrozen(paths), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('canonicalizes an existing explicit Codex Home and keeps Web state beside it', () => {
  const root = mkdtempSync(join(tmpdir(), 'codex-explicit-home-'))
  try {
    const home = join(root, 'codex home')
    mkdirSync(home)
    const resolved = resolveCodexHome({ CODEX_HOME: home }, root)
    assert.equal(resolved, home)
    assert.equal(resolveWebDataRoot(resolved), join(root, '.codex-web'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('resolves an executable from a PATH directory containing spaces', () => {
  const root = mkdtempSync(join(tmpdir(), 'codex-path-'))
  try {
    const executable = installFakeExecutable(root)
    const paths = resolveCodexPaths({ PATH: executable.directory }, root)
    assert.equal(paths.codexExecutable, executable.executable)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

function installFakeExecutable(root: string) {
  const directory = join(root, 'codex cli')
  mkdirSync(directory)
  const executable = join(directory, process.platform === 'win32' ? 'codex.exe' : 'codex')
  writeFileSync(executable, '')
  return { directory, executable }
}

void test('rejects missing explicit homes and absent executables', () => {
  assert.throws(
    () => resolveCodexHome({ CODEX_HOME: join(tmpdir(), 'missing-codex-home') }, tmpdir()),
    /existing directory/u,
  )
  assert.throws(
    () =>
      resolveCodexPaths({ PATH: [join(tmpdir(), 'missing-codex-bin')].join(delimiter) }, tmpdir()),
    /not found on PATH/u,
  )
})
