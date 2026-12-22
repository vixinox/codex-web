import type { CodexOwnerPort } from '../../codex/owner-port.js'
import type { OwnerMethodContext } from '../session-runtime.js'
import { requireOwner } from '../owner-context.js'
import { OwnerMethodError } from '../errors.js'
import { isRecord, safeId } from './validation.js'
import { skillsForCwd, summarizeSkill } from '../../skills.js'
import { readCodexProject } from '../../project-catalog.js'

type Dependencies = {
  codex: Pick<CodexOwnerPort, 'getStatus' | 'modelCatalog' | 'getReady' | 'start' | 'restart'>
}

export function createCodexOperations(dependencies: Dependencies) {
  return {
    async codexStatus(context: OwnerMethodContext) {
      const owner = requireOwner(context)
      const status = dependencies.codex.getStatus(owner.ownerId)
      return {
        ...status,
        activeTurns: status.activeTurns ?? 0,
      }
    },

    async capabilitiesList(context: OwnerMethodContext) {
      const owner = requireOwner(context)
      try {
        return { models: await dependencies.codex.modelCatalog(owner.ownerId) }
      } catch (error) {
        throw new OwnerMethodError('CODEX_UNAVAILABLE', true, { cause: error })
      }
    },

    async configurationContextWindowRead(context: OwnerMethodContext) {
      const owner = requireOwner(context)
      const client = await readyClient(owner.ownerId)
      try {
        const result = await client.request('config/read', { includeLayers: false })
        const configured =
          isRecord(result) && isRecord(result.config)
            ? result.config.model_context_window
            : undefined
        return {
          modelContextWindow:
            typeof configured === 'number' && Number.isSafeInteger(configured) && configured > 0
              ? configured
              : null,
          source:
            typeof configured === 'number' && Number.isSafeInteger(configured) && configured > 0
              ? 'configured'
              : 'unavailable',
        }
      } catch (error) {
        throw new OwnerMethodError('CODEX_UNAVAILABLE', true, { cause: error })
      }
    },

    async configurationContextWindowWrite(
      context: OwnerMethodContext,
      input: { modelContextWindow?: unknown },
    ) {
      const owner = requireOwner(context)
      const value = input.modelContextWindow
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0)
        throw new OwnerMethodError('INVALID_PARAMS')
      const client = await readyClient(owner.ownerId)
      try {
        await client.request('config/value/write', {
          keyPath: 'model_context_window',
          value,
          mergeStrategy: 'replace',
        })
        return { modelContextWindow: value, source: 'configured' }
      } catch (error) {
        throw new OwnerMethodError('CODEX_UNAVAILABLE', true, { cause: error })
      }
    },

    async codexLifecycle(context: OwnerMethodContext, input: { operation?: unknown }) {
      const owner = requireOwner(context)
      if (input.operation !== 'start' && input.operation !== 'restart')
        throw new OwnerMethodError('INVALID_PARAMS')
      try {
        await dependencies.codex[input.operation](owner.ownerId)
        return this.codexStatus(context)
      } catch (error) {
        throw new OwnerMethodError('CODEX_UNAVAILABLE', true, { cause: error })
      }
    },

    async skillsList(context: OwnerMethodContext, input: { projectId?: unknown }) {
      const owner = requireOwner(context)
      if (input.projectId != null && !safeId(input.projectId))
        throw new OwnerMethodError('PROJECT_NOT_FOUND')
      if (typeof input.projectId !== 'string') throw new OwnerMethodError('PROJECT_NOT_FOUND')
      const client = await readyClient(owner.ownerId)
      try {
        const project = await readCodexProject(client, input.projectId, context.signal)
        const cwd = project.roots[0]
        if (!cwd) throw new OwnerMethodError('PROJECT_NOT_FOUND')
        const result = await client.request('skills/list', { cwds: [cwd] })
        return skillsForCwd(result, cwd).map(summarizeSkill)
      } catch (error) {
        throw new OwnerMethodError('CODEX_UNAVAILABLE', true, { cause: error })
      }
    },
  }
  async function readyClient(ownerId: string) {
    try {
      return await dependencies.codex.getReady(ownerId)
    } catch (error) {
      throw new OwnerMethodError('CODEX_UNAVAILABLE', true, { cause: error })
    }
  }
}
