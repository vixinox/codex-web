import { getOwnerBridge } from '@/lib/bridge/owner-runtime'

export type ContextWindowConfig = { modelContextWindow: number | null }

export const ownerSettings = {
  configuration: {
    read: (signal?: AbortSignal) =>
      getOwnerBridge().request<ContextWindowConfig>('configuration.contextWindow.read', undefined, {
        signal,
      }),
    write: (modelContextWindow: number) =>
      getOwnerBridge().request(
        'configuration.contextWindow.write',
        { modelContextWindow },
        { mutation: true },
      ),
  },
}
