import { describe, expect, it } from 'vitest'

import { composerCapabilitiesFromModels } from './model/composer-capabilities'
import { syncComposerPreferences } from './state/model-selection-sync'

const current = {
  model: 'gpt-5.6-sol' as const,
  effort: 'medium' as const,
  collaborationMode: 'plan' as const,
}
const owner = composerCapabilitiesFromModels(
  [
    { id: 'gpt-5.6-sol', displayName: 'Sol', reasoningEfforts: ['low', 'medium', 'high'] },
    { id: 'gpt-5.6-terra', displayName: 'Terra', reasoningEfforts: ['low', 'medium', 'high'] },
    { id: 'gpt-5.5', displayName: '5.5', reasoningEfforts: ['low', 'medium', 'high'] },
  ],
  'full',
  { attachments: true, contextUsage: true },
)
const workspaceWrite = composerCapabilitiesFromModels(
  [{ id: 'gpt-5.6-terra', displayName: 'Terra', reasoningEfforts: ['low', 'medium'] }],
  'workspaceWrite',
  { attachments: false, contextUsage: true },
)

describe('Thread Composer selection sync', () => {
  it('overrides only settings supplied by the Thread truth', () => {
    expect(syncComposerPreferences(current, { model: 'gpt-5.6-terra' }, owner)).toEqual({
      ...current,
      model: 'gpt-5.6-terra',
    })
    expect(syncComposerPreferences(current, { reasoningEffort: 'high' }, owner)).toEqual({
      ...current,
      effort: 'high',
    })
  })

  it('keeps local values when the Thread fields are missing or unavailable', () => {
    expect(syncComposerPreferences(current, undefined, owner)).toEqual(current)
    expect(syncComposerPreferences(current, { reasoningEffort: 'high' }, workspaceWrite)).toEqual({
      ...current,
      model: 'gpt-5.6-terra',
    })
    expect(syncComposerPreferences(current, { model: 'gpt-5.6-sol' }, workspaceWrite)).toEqual({
      ...current,
      model: 'gpt-5.6-terra',
    })
  })

  it('updates server-owned effort independently of a manual model choice', () => {
    expect(
      syncComposerPreferences(
        { ...current, model: 'gpt-5.5', overrides: { model: true } },
        { model: 'gpt-5.6-sol', reasoningEffort: 'high' },
        owner,
      ),
    ).toEqual({ ...current, model: 'gpt-5.5', effort: 'high', overrides: { model: true } })
  })

  it('preserves explicitly chosen draft values when a reopened Thread has stale settings', () => {
    const preferences = {
      ...current,
      model: 'gpt-5.5',
      effort: 'high',
      overrides: { model: true, effort: true },
    }
    expect(
      syncComposerPreferences(
        preferences,
        { model: 'gpt-5.6-sol', reasoningEffort: 'medium' },
        owner,
      ),
    ).toEqual(preferences)
  })

  it('normalizes effort against the selected model instead of the catalog union', () => {
    const capabilities = composerCapabilitiesFromModels(
      [
        { id: 'model-a', displayName: 'A', reasoningEfforts: ['low', 'high'] },
        {
          id: 'model-b',
          displayName: 'B',
          reasoningEfforts: ['medium'],
          defaultReasoningEffort: 'medium',
        },
      ],
      'full',
      { attachments: true, contextUsage: true },
    )
    expect(
      syncComposerPreferences(
        { ...current, model: 'model-b', effort: 'high' },
        undefined,
        capabilities,
      ),
    ).toMatchObject({ model: 'model-b', effort: 'medium' })
  })
})
