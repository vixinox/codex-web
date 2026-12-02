import type { RemoteSettings, RemoteSettingsStore } from '../../remote/settings-store.js'
import { parseRemoteSettings } from '../../remote/settings-store.js'
import { OwnerMethodError } from '../errors.js'
import { requireOwner } from '../owner-context.js'
import type { OwnerMethodContext } from '../session-runtime.js'
import { testRemoteDeployment } from '../../remote/deployment-health.js'

export function createRemoteConfigurationOperations(
  store: RemoteSettingsStore | undefined,
  active: RemoteSettings | null,
) {
  function snapshot() {
    const saved = store?.read() ?? null
    return {
      saved,
      active,
      restartRequired:
        saved?.appOrigin !== active?.appOrigin || saved?.relayUrl !== active?.relayUrl,
    }
  }
  return {
    async remoteConfigurationTest(context: OwnerMethodContext, input: unknown) {
      requireOwner(context)
      if (context.transport.kind !== 'local') throw new OwnerMethodError('LOCAL_TRANSPORT_REQUIRED')
      if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        !('target' in input) ||
        (input.target !== 'app' && input.target !== 'relay') ||
        !('url' in input) ||
        typeof input.url !== 'string' ||
        input.url.length > 2048
      )
        throw new OwnerMethodError('INVALID_PARAMS')
      return testRemoteDeployment(input.target, input.url, context.signal)
    },
    remoteConfigurationRead(context: OwnerMethodContext) {
      requireOwner(context)
      return snapshot()
    },
    async remoteConfigurationWrite(context: OwnerMethodContext, input: unknown) {
      requireOwner(context)
      if (context.transport.kind !== 'local') throw new OwnerMethodError('LOCAL_TRANSPORT_REQUIRED')
      if (!store) throw new OwnerMethodError('REMOTE_UNAVAILABLE')
      let settings: RemoteSettings | null
      try {
        settings = parseRemoteSettings(input)
      } catch (cause) {
        throw new OwnerMethodError('INVALID_PARAMS', false, { cause })
      }
      await store.write(settings)
      return snapshot()
    },
  }
}
