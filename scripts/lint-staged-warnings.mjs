import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'

const repoRoot = runGit(['rev-parse', '--show-toplevel']).trim()
const entries = parseIndexEntries(runGit(['ls-files', '--stage', '-z']))
const changed = runGit(['diff', '--cached', '--name-only', '--diff-filter=ACMRD', '-z'])
  .split('\0')
  .filter(Boolean)
const lintable = /\.(?:[cm]?[jt]s|[jt]sx)$/u
const configurationChanged = changed.some(
  (path) =>
    /(?:^|\/)(?:\.oxlintrc[^/]*|tsconfig[^/]*\.json|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/u.test(
      path,
    ) || path === 'scripts/lint-staged-warnings.mjs',
)
const paths = entries
  .map((entry) => entry.path)
  .filter((path) => lintable.test(path) && (configurationChanged || changed.includes(path)))
if (paths.length === 0) process.exit(0)
const temporaryRoot = mkdtempSync(join(tmpdir(), 'oxlint-staged-'))
const stagedRoot = join(temporaryRoot, 'index')
try {
  const blobs = readBlobs(entries)
  mkdirSync(stagedRoot, { recursive: true })
  for (const { path, oid } of entries) {
    const destination = resolve(stagedRoot, path)
    if (!destination.startsWith(stagedRoot + sep)) throw new Error(`Invalid index path: ${path}`)
    const content = blobs.get(oid)
    if (!content) throw new Error(`Missing index blob: ${path}`)
    mkdirSync(dirname(destination), { recursive: true })
    writeFileSync(destination, content)
  }
  // Package-local links are necessary for workspace aliases and package-specific types.
  for (const dir of [
    '',
    ...new Set(
      entries
        .map((entry) => entry.path.match(/^packages\/[^/]+/u)?.[0])
        .filter((path) => path !== undefined),
    ),
  ]) {
    const source = join(repoRoot, dir, 'node_modules')
    if (existsSync(source))
      symlinkSync(
        source,
        join(stagedRoot, dir, 'node_modules'),
        process.platform === 'win32' ? 'junction' : 'dir',
      )
  }
  const differs = entries
    .filter((entry) => paths.includes(entry.path))
    .some((entry) => {
      try {
        return !readFileSync(join(repoRoot, entry.path)).equals(
          blobs.get(entry.oid) ?? Buffer.alloc(0),
        )
      } catch {
        return true
      }
    })
  console.log(
    `lint:staged checks the Git index snapshot${differs ? '; staged files differ from the working tree' : ''}.`,
  )
  const groups = new Map()
  for (const path of paths) {
    let dir = dirname(path)
    while (dir !== '.' && !existsSync(join(stagedRoot, dir, 'tsconfig.json'))) dir = dirname(dir)
    const config =
      /(?:^|\/)scripts\/.*\.mjs$/u.test(path) && existsSync(join(stagedRoot, 'tsconfig.tools.json'))
        ? 'tsconfig.tools.json'
        : join(dir, 'tsconfig.json')
    const group = groups.get(config) ?? []
    group.push(path)
    groups.set(config, group)
  }
  for (const [config, files] of groups) {
    const result = spawnSync(
      process.execPath,
      [
        join(repoRoot, 'node_modules/oxlint/bin/oxlint'),
        '--config',
        join(stagedRoot, '.oxlintrc.json'),
        '--tsconfig',
        join(stagedRoot, config),
        '--max-warnings=0',
        '--report-unused-disable-directives-severity',
        'error',
        ...files,
      ],
      { cwd: stagedRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
    )
    if (result.error) throw result.error
    if (result.stdout) process.stdout.write(result.stdout.replaceAll(stagedRoot + sep, ''))
    if (result.stderr) process.stderr.write(result.stderr.replaceAll(stagedRoot + sep, ''))
    if (result.status !== 0) process.exitCode = 1
  }
} finally {
  // Only this freshly-created temporary directory is removed.
  rmSync(temporaryRoot, { recursive: true, force: true })
}

/** @param {{oid:string}[]} indexEntries */
function readBlobs(indexEntries) {
  const objectIds = [...new Set(indexEntries.map(({ oid }) => oid))]
  if (objectIds.length === 0) return new Map()
  const result = spawnSync('git', ['cat-file', '--batch'], {
    cwd: repoRoot,
    input: `${objectIds.join('\n')}\n`,
    encoding: null,
    maxBuffer: 1024 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`Unable to read Git objects: ${String(result.stderr)}`)

  const blobs = new Map()
  let offset = 0
  for (const expectedOid of objectIds) {
    const headerEnd = result.stdout.indexOf(10, offset)
    if (headerEnd < 0) throw new Error('Git returned an incomplete object header.')
    const [oid, type, sizeText] = result.stdout.toString('ascii', offset, headerEnd).split(' ')
    const size = Number(sizeText)
    if (oid !== expectedOid || type !== 'blob' || !Number.isSafeInteger(size))
      throw new Error(`Unexpected Git object response for ${expectedOid}.`)
    const contentStart = headerEnd + 1
    const contentEnd = contentStart + size
    if (result.stdout[contentEnd] !== 10)
      throw new Error(`Git object ${expectedOid} was truncated.`)
    blobs.set(oid, result.stdout.subarray(contentStart, contentEnd))
    offset = contentEnd + 1
  }
  return blobs
}

/** @param {string[]} args */
function runGit(args) {
  const result = spawnSync('git', args, { cwd: process.cwd(), encoding: 'utf8' })

  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(result.stderr.trim())

  return result.stdout
}

/** @param {string} output */
function parseIndexEntries(output) {
  return output
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const tab = entry.indexOf('\t')
      const [mode, oid, stage] = entry.slice(0, tab).split(' ')
      return { mode, oid, stage, path: entry.slice(tab + 1) }
    })
    .filter(({ stage }) => stage === '0')
}
