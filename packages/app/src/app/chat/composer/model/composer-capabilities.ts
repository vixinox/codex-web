import type { ChatAccess, ChatEffort, ChatModel } from '@/app/chat/model/composer-types'

/**
 * Runtime differences a Composer surface hands to the shared renderer.
 * Runtime capabilities stay explicit; the renderer does not infer them from
 * authentication or connection state.
 */
export type ComposerCapabilities = {
  attachments: boolean
  contextUsage: boolean
  availableModels: readonly ChatModel[]
  modelDisplayNames: Readonly<Record<string, string>>
  modelDefaultEfforts: Readonly<Record<string, string>>
  modelEfforts: Readonly<Record<string, readonly ChatEffort[]>>
  availableEfforts: readonly ChatEffort[]
  access: ChatAccess
}

export type RuntimeCapabilityModel = {
  id: string
  displayName: string
  defaultReasoningEffort?: string
  reasoningEfforts: readonly (string | { id: string })[]
  inputModalities?: readonly string[]
}

export function composerCapabilitiesFromModels(
  models: readonly RuntimeCapabilityModel[],
  access: ChatAccess,
  base: Pick<ComposerCapabilities, 'attachments' | 'contextUsage'>,
): ComposerCapabilities {
  return {
    ...base,
    availableModels: models.map((model) => model.id),
    modelDisplayNames: Object.fromEntries(
      models.map((model) => [model.id, model.displayName || model.id]),
    ),
    modelDefaultEfforts: Object.fromEntries(
      models.flatMap((model) =>
        model.defaultReasoningEffort ? [[model.id, model.defaultReasoningEffort]] : [],
      ),
    ),
    modelEfforts: Object.fromEntries(
      models.map((model) => [
        model.id,
        model.reasoningEfforts.map((effort) => (typeof effort === 'string' ? effort : effort.id)),
      ]),
    ),
    availableEfforts: [
      ...new Set(
        models.flatMap((model) =>
          model.reasoningEfforts.map((effort) => (typeof effort === 'string' ? effort : effort.id)),
        ),
      ),
    ],
    access,
  }
}

const emptyComposerCapabilities = (access: ChatAccess): ComposerCapabilities => ({
  attachments: access === 'full',
  contextUsage: true,
  availableModels: [],
  modelDisplayNames: {},
  modelDefaultEfforts: {},
  modelEfforts: {},
  availableEfforts: [],
  access,
})

export const EMPTY_OWNER_COMPOSER_CAPABILITIES = emptyComposerCapabilities('full')

export function defaultComposerPreferences(
  capabilities: ComposerCapabilities,
  collaborationMode: 'default' | 'plan' = 'default',
) {
  const model = capabilities.availableModels[0] ?? ''
  const preferredEffort = model ? capabilities.modelDefaultEfforts[model] : undefined
  const efforts = capabilities.modelEfforts[model] ?? capabilities.availableEfforts
  return {
    model,
    effort:
      preferredEffort && efforts.includes(preferredEffort) ? preferredEffort : (efforts[0] ?? ''),
    collaborationMode,
  }
}
