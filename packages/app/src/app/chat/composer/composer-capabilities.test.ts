import { describe, expect, it } from 'vitest'

import { composerCapabilitiesFromModels } from './model/composer-capabilities'

describe('composer capability config', () => {
  it('projects runtime model labels, defaults, and arbitrary efforts', () => {
    const capability = composerCapabilitiesFromModels(
      [
        {
          id: 'gpt-7-new',
          displayName: '7 New',
          defaultReasoningEffort: 'deep',
          reasoningEfforts: [{ id: 'deep' }, { id: 'low' }],
        },
      ],
      'full',
      { attachments: true, contextUsage: true },
    )
    expect(capability.availableModels).toEqual(['gpt-7-new'])
    expect(capability.availableEfforts).toEqual(['deep', 'low'])
    expect(capability.modelDisplayNames).toEqual({ 'gpt-7-new': '7 New' })
    expect(capability.modelDefaultEfforts).toEqual({ 'gpt-7-new': 'deep' })
  })
})
