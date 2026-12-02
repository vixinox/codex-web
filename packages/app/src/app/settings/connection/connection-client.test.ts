import { describe, expect, it, vi } from 'vitest'
import { createConnectionClient } from './connection-client'

describe('remote configuration client', () => {
  it('reads server state and saves an explicit configuration or disable request', async () => {
    const configuration = { appOrigin: 'https://app.example', relayUrl: 'wss://relay.example/ws' }
    const state = { saved: configuration, active: null, restartRequired: true }
    const request = vi.fn().mockResolvedValue(state)
    const client = createConnectionClient({ request })
    expect(await client.getRemoteConfiguration()).toEqual(state)
    expect(request).toHaveBeenLastCalledWith('owner.remote.configuration.read')
    expect(await client.saveRemoteConfiguration(configuration)).toEqual(state)
    expect(request).toHaveBeenLastCalledWith('owner.remote.configuration.write', { configuration })
    await client.saveRemoteConfiguration(null)
    expect(request).toHaveBeenLastCalledWith('owner.remote.configuration.write', {
      configuration: null,
    })
  })

  it('propagates rejection and refuses a malformed successful response', async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error('Local access required'))
      .mockResolvedValueOnce({ saved: null, active: null })
    const client = createConnectionClient({ request })
    await expect(client.saveRemoteConfiguration(null)).rejects.toThrow('Local access required')
    await expect(client.getRemoteConfiguration()).rejects.toThrow(
      'Invalid remote configuration response',
    )
  })

  it('checks the requested address without saving it and rejects mismatched probe responses', async () => {
    const url = 'https://app.example'
    const result = {
      target: 'app',
      url,
      status: 'healthy',
      message: 'App is available',
      relayUrl: 'wss://relay.example/ws',
    }
    const request = vi
      .fn()
      .mockResolvedValueOnce(result)
      .mockResolvedValueOnce({ ...result, url: 'https://other.example' })
    const client = createConnectionClient({ request })
    expect(await client.testRemoteAddress('app', url)).toEqual(result)
    expect(request).toHaveBeenLastCalledWith('owner.remote.configuration.test', {
      target: 'app',
      url,
    })
    await expect(client.testRemoteAddress('app', url)).rejects.toThrow('does not match')
    expect(
      request.mock.calls.every(([method]) => method === 'owner.remote.configuration.test'),
    ).toBe(true)
  })
})
