import { randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import type { CodexOwnerPort } from '../../codex/owner-port.js'
import type { OwnerMethodContext } from '../session-runtime.js'
import { requireOwner } from '../owner-context.js'
import { OwnerMethodError } from '../errors.js'
import {
  listCodexProjects,
  normalizePath,
  parseCodexProject,
  readCodexProject,
} from '../../project-catalog.js'

export function createWorkspaceOperations(dependencies: Pick<CodexOwnerPort, 'ensureStarted'>) {
  const idempotencyKeys = new Map<string, string>()
  return {
    async projectsList(context: OwnerMethodContext) {
      const owner = requireOwner(context)
      try {
        const client = await dependencies.ensureStarted(owner.ownerId)
        const projects = await listCodexProjects(client, context.signal)
        return { projects: projects.map(({ raw }) => raw) }
      } catch (error) {
        throw asCodexError(error)
      }
    },

    async projectRead(context: OwnerMethodContext, input: { projectId?: unknown }) {
      const owner = requireOwner(context)
      if (typeof input.projectId !== 'string' || !input.projectId)
        throw new OwnerMethodError('INVALID_PARAMS')
      try {
        const client = await dependencies.ensureStarted(owner.ownerId)
        return (await readCodexProject(client, input.projectId, context.signal)).raw
      } catch (error) {
        throw asCodexError(error)
      }
    },

    async projectCreate(context: OwnerMethodContext, input: { name?: unknown; path?: unknown }) {
      const owner = requireOwner(context)
      if (
        typeof input.name !== 'string' ||
        typeof input.path !== 'string' ||
        !path.isAbsolute(input.path)
      )
        throw new OwnerMethodError('INVALID_PARAMS')
      const name = input.name.trim()
      if (!name || name.length > 128) throw new OwnerMethodError('INVALID_PARAMS')
      let directory: string
      try {
        if (!(await stat(input.path)).isDirectory()) throw new Error('Directory required')
        directory = await realpath(input.path)
      } catch (error) {
        throw new OwnerMethodError('INVALID_PARAMS', false, { cause: error })
      }
      const idempotencyMapKey = `${owner.ownerId}\0${normalizePath(directory)}\0${name}`
      try {
        const client = await dependencies.ensureStarted(owner.ownerId)
        let idempotencyKey = idempotencyKeys.get(idempotencyMapKey)
        if (!idempotencyKey) {
          const current = await listCodexProjects(client, context.signal)
          const roots = current.flatMap((project) => project.roots)
          const canonicalRoots = await Promise.all(
            roots.map(async (root) => {
              try {
                return await realpath(root)
              } catch {
                // A deleted Project directory remains in the Codex catalog.
                // Its stored root can still be compared lexically.
                return root
              }
            }),
          )
          if (canonicalRoots.some((root) => normalizePath(root) === normalizePath(directory)))
            throw new OwnerMethodError('PROJECT_EXISTS')
          idempotencyKey = randomUUID()
          idempotencyKeys.set(idempotencyMapKey, idempotencyKey)
        }
        const result = await client.request(
          'project/create',
          { name, roots: [{ path: directory }], idempotencyKey },
          context.signal,
        )
        if (!isRecord(result) || !isRecord(result.project))
          throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
        const project = parseCodexProject(result.project)
        if (
          !project ||
          project.name !== name ||
          !project.roots.some((root) => normalizePath(root) === normalizePath(directory))
        )
          throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
        idempotencyKeys.delete(idempotencyMapKey)
        return project.raw
      } catch (error) {
        throw asCodexError(error)
      }
    },

    async projectRename(
      context: OwnerMethodContext,
      input: { projectId?: unknown; name?: unknown },
    ) {
      const owner = requireOwner(context)
      if (
        typeof input.projectId !== 'string' ||
        !input.projectId ||
        typeof input.name !== 'string' ||
        !input.name.trim()
      )
        throw new OwnerMethodError('INVALID_PARAMS')
      try {
        const client = await dependencies.ensureStarted(owner.ownerId)
        const result = await client.request(
          'project/update',
          { projectId: input.projectId, name: input.name.trim() },
          context.signal,
        )
        if (!isRecord(result) || !isRecord(result.project))
          throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
        const project = parseCodexProject(result.project)
        if (!project || project.id !== input.projectId || project.name !== input.name.trim())
          throw new OwnerMethodError('CODEX_PROTOCOL_ERROR')
        return project.raw
      } catch (error) {
        throw asCodexError(error)
      }
    },

    async projectDelete(context: OwnerMethodContext, input: { projectId?: unknown }) {
      const owner = requireOwner(context)
      if (typeof input.projectId !== 'string' || !input.projectId)
        throw new OwnerMethodError('INVALID_PARAMS')
      try {
        await (
          await dependencies.ensureStarted(owner.ownerId)
        ).request('project/delete', { projectId: input.projectId }, context.signal)
        return { deleted: true }
      } catch (error) {
        throw asCodexError(error)
      }
    },
  }
}

function asCodexError(error: unknown) {
  if (error instanceof OwnerMethodError) return error
  return new OwnerMethodError('CODEX_UNAVAILABLE', true, { cause: error })
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
