import type { ComposerCapabilities } from '../model/composer-capabilities'
import type { ComposerPreferences } from './composer-store'
import type { ChatEffort, ChatModel } from '@/app/chat/model/composer-types'

export type ThreadComposerSelection = {
  model?: ChatModel
  reasoningEffort?: ChatEffort
}

export function syncComposerPreferences(
  current: ComposerPreferences,
  thread: ThreadComposerSelection | undefined,
  capabilities: ComposerCapabilities,
): ComposerPreferences {
  if (capabilities.availableModels.length === 0 || capabilities.availableEfforts.length === 0)
    return current
  const defaultModel = capabilities.availableModels[0] ?? ''
  const model =
    thread?.model &&
    !current.overrides?.model &&
    capabilities.availableModels.includes(thread.model) &&
    thread.model
      ? thread.model
      : capabilities.availableModels.includes(current.model)
        ? current.model
        : defaultModel
  const efforts = capabilities.modelEfforts[model] ?? capabilities.availableEfforts
  const defaultEffort =
    capabilities.modelDefaultEfforts[model] &&
    efforts.includes(capabilities.modelDefaultEfforts[model])
      ? capabilities.modelDefaultEfforts[model]
      : (efforts[0] ?? '')
  const effort =
    thread?.reasoningEffort &&
    !current.overrides?.effort &&
    efforts.includes(thread.reasoningEffort) &&
    thread.reasoningEffort
      ? thread.reasoningEffort
      : efforts.includes(current.effort)
        ? current.effort
        : defaultEffort
  return { ...current, model, effort }
}
