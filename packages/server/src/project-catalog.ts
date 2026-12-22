import path from 'node:path'
import type { CodexOwnerClient } from './codex/owner-port.js'
import { OwnerMethodError } from './owner/errors.js'

export type CodexProject = {
  id: string
  name: string
  roots: string[]
  raw: Record<string, unknown>
}

export async function listCodexProjects(client: CodexOwnerClient, signal?: AbortSignal) {
  const projects: CodexProject[] = []
  const ids = new Set<string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  let pageCount = 0
  do {
    pageCount += 1
    if (pageCount > 1_000) throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
    // oxlint-disable-next-line no-await-in-loop -- Each page depends on the preceding cursor.
    const response = await client.request(
      'project/list',
      { ...(cursor ? { cursor } : {}), limit: 100 },
      signal,
    )
    if (!isRecord(response) || !Array.isArray(response.data))
      throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
    for (const value of response.data) {
      const project = parseCodexProject(value)
      if (!project || ids.has(project.id)) throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
      projects.push(project)
      ids.add(project.id)
    }
    if (
      response.nextCursor !== undefined &&
      response.nextCursor !== null &&
      (typeof response.nextCursor !== 'string' || !response.nextCursor)
    )
      throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
    cursor = typeof response.nextCursor === 'string' ? response.nextCursor : undefined
    if (cursor && cursors.has(cursor)) throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
    if (cursor) cursors.add(cursor)
  } while (cursor)
  return projects
}

export async function readCodexProject(
  client: CodexOwnerClient,
  projectId: string,
  signal?: AbortSignal,
) {
  const response = await client.request('project/read', { projectId }, signal)
  if (!isRecord(response) || !isRecord(response.project))
    throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
  const project = parseCodexProject(response.project)
  if (!project || project.id !== projectId) throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
  return project
}

export function parseCodexProject(value: unknown): CodexProject | null {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !value.id ||
    typeof value.name !== 'string' ||
    !Array.isArray(value.roots)
  )
    return null
  const roots: string[] = []
  for (const root of value.roots) {
    if (!isRecord(root) || typeof root.path !== 'string' || !path.isAbsolute(root.path)) return null
    roots.push(root.path)
  }
  if (new Set(roots.map(normalizePath)).size !== roots.length) return null
  return { id: value.id, name: value.name, roots, raw: value }
}

export function normalizePath(value: string) {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function projectIdForThreadPath(
  cwd: string,
  projects: readonly Pick<CodexProject, 'id' | 'roots'>[],
) {
  const normalizedCwd = normalizePath(cwd)
  let matchedProject: (typeof projects)[number] | undefined
  let matchedRootLength = -1

  for (const project of projects) {
    for (const root of project.roots) {
      const normalizedRoot = normalizePath(root)
      const relative = path.relative(normalizedRoot, normalizedCwd)
      if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
        continue
      if (normalizedRoot.length > matchedRootLength) {
        matchedProject = project
        matchedRootLength = normalizedRoot.length
      }
    }
  }

  return matchedProject?.id ?? null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
