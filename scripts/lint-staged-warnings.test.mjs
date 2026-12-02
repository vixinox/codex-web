import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const repoRoot = fileURLToPath(new URL('../', import.meta.url))
const scriptPath = join(repoRoot, 'scripts/lint-staged-warnings.mjs')

void test('staged lint checks only the index and rejects existing warnings', async (context) => {
  const fixture = createRepository(context)
  fixture.write('src/file.ts', 'export const value = 1\n')
  fixture.commit()

  fixture.write('src/file.ts', 'export const value = 2\n')
  fixture.stage('src/file.ts')
  fixture.write('src/file.ts', 'const unstagedError = 1\n')
  const stagedOnly = fixture.lint()
  assert.equal(stagedOnly.status, 0)
  assert.match(stagedOnly.stdout, /checks the Git index snapshot/u)

  fixture.write('src/new.ts', "console.log('new warning')\n")
  fixture.stage('src/new.ts')
  const newWarning = fixture.lint()
  assert.equal(newWarning.status, 1)
  assert.match(newWarning.stdout + newWarning.stderr, /no-console/u)
})

void test('staged lint blocks errors and accepts deleted or documentation-only changes', async (context) => {
  const fixture = createRepository(context)
  fixture.write('src/file.ts', 'export const value = 1\n')
  fixture.commit()

  fixture.write('src/broken.ts', 'const unused = 1\n')
  fixture.stage('src/broken.ts')
  const error = fixture.lint()
  assert.equal(error.status, 1)
  assert.match(error.stdout + error.stderr, /no-unused-vars/u)

  fixture.remove('src/broken.ts')
  fixture.write('docs/note.md', '# Note\n')
  fixture.stage('src/broken.ts', 'docs/note.md')
  assert.equal(fixture.lint().status, 0)
})

void test('staged lint rejects warnings in renamed files', async (context) => {
  const fixture = createRepository(context)
  fixture.write('src/old.ts', "console.log('baseline')\n")
  fixture.commit()

  fixture.rename('src/old.ts', 'src/new.ts')
  fixture.stage('src/old.ts', 'src/new.ts')
  assert.equal(fixture.lint().status, 1)
})

void test('configuration changes check unchanged files and JavaScript tests', (context) => {
  const fixture = createRepository(context)
  fixture.write('src/hidden.test.mjs', "console.log('warning')\n")
  fixture.commit()
  fixture.write('.oxlintrc.json', JSON.stringify({ rules: { 'no-console': 'error' } }))
  fixture.stage('.oxlintrc.json')
  // Unstaged configuration cannot relax the staged rule.
  fixture.write('.oxlintrc.json', JSON.stringify({ rules: { 'no-console': 'off' } }))
  const result = fixture.lint()
  assert.equal(result.status, 1)
  assert.match(result.stdout + result.stderr, /hidden.test.mjs/u)
})

void test('staged lint resolves package types from the index configuration', (context) => {
  const fixture = createRepository(context)
  fixture.write(
    '.oxlintrc.json',
    JSON.stringify({
      plugins: ['typescript'],
      options: { typeAware: true },
      rules: { 'typescript/no-floating-promises': 'error' },
    }),
  )
  fixture.write(
    'packages/example/tsconfig.json',
    JSON.stringify({
      compilerOptions: {
        strict: true,
        target: 'ES2024',
        module: 'ESNext',
        moduleResolution: 'bundler',
        paths: { '@fixture/*': ['./types/*'] },
      },
      include: ['src', 'types'],
    }),
  )
  fixture.write(
    'packages/example/types/action.ts',
    'export declare function execute(): Promise<void>\n',
  )
  fixture.write(
    'packages/example/src/action.test.ts',
    "import { execute } from '@fixture/action'\nvoid execute()\n",
  )
  fixture.commit()
  fixture.write(
    'packages/example/src/action.test.ts',
    "import { execute } from '@fixture/action'\nexecute()\n",
  )
  fixture.stage('packages/example/src/action.test.ts')
  const result = fixture.lint()
  assert.equal(result.status, 1)
  assert.match(result.stdout + result.stderr, /no-floating-promises/u)
})

/** @param {import("node:test").TestContext} context */
function createRepository(context) {
  const root = mkdtempSync(join(tmpdir(), 'lint-staged-regression-'))
  context.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'src'), { recursive: true })
  mkdirSync(join(root, 'scripts'), { recursive: true })
  symlinkSync(join(repoRoot, 'node_modules'), join(root, 'node_modules'), 'junction')
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n')
  writeFileSync(
    join(root, '.oxlintrc.json'),
    JSON.stringify({ rules: { 'no-console': 'warn', 'no-unused-vars': 'error' } }),
  )
  writeFileSync(
    join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: {}, include: ['src'] }),
  )
  writeFileSync(
    join(root, 'tsconfig.app.json'),
    JSON.stringify({ compilerOptions: {}, include: ['src'] }),
  )
  writeFileSync(join(root, 'scripts/lint-staged-warnings.mjs'), readFileSyncScript())
  runGit(root, ['init', '--quiet'])
  runGit(root, ['config', 'user.name', 'Test'])
  runGit(root, ['config', 'user.email', 'test@example.invalid'])

  return {
    root,
    /** @param {string} path @param {string} contents */
    write(path, contents) {
      const absolutePath = join(root, path)
      mkdirSync(join(absolutePath, '..'), { recursive: true })
      writeFileSync(absolutePath, contents)
    },
    /** @param {string} path */
    remove(path) {
      rmSync(join(root, path), { force: true })
    },
    /** @param {string} from @param {string} to */
    rename(from, to) {
      const source = join(root, from)
      mkdirSync(join(root, to, '..'), { recursive: true })
      renameSync(source, join(root, to))
    },
    /** @param {...string} paths */
    stage(...paths) {
      runGit(root, ['add', '--', ...paths])
    },
    commit() {
      runGit(root, ['add', '--all'])
      runGit(root, ['commit', '--quiet', '-m', 'fixture'])
    },
    lint() {
      return spawnSync(process.execPath, [join(root, 'scripts/lint-staged-warnings.mjs')], {
        cwd: root,
        encoding: 'utf8',
      })
    },
  }
}

function readFileSyncScript() {
  return readFileSync(scriptPath)
}

/** @param {string} root @param {string[]} args */
function runGit(root, args) {
  execFileSync('git', args, { cwd: root, stdio: 'ignore' })
}
