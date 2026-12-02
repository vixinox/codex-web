import type { ServerConfig } from '../config.js'
import { createHttpServer } from '../http/server-base.js'
import type { AppDependencies } from '../http/types.js'
import { createOwnerApplicationRuntime } from './runtime.js'
import { registerHealthRoutes } from '../http/health-routes.js'
import { registerOwnerWebSocket } from './websocket.js'
import {
  OWNER_IPC_MANAGEMENT_COMMANDS,
  createOwnerIpcManagementDispatcher,
} from './ipc-management.js'
import { startOwnerIpcServer } from './ipc.js'

export async function buildOwnerServer(config: ServerConfig, dependencies: AppDependencies) {
  const app = await createHttpServer({
    trustedOrigins: config.trustedOrigins,
    enforceOriginChecks: config.enforceOriginChecks,
  })
  const context = { config, dependencies }
  const runtime = createOwnerApplicationRuntime(dependencies, {
    dataRoot: config.dataRoot,
    trustedOrigins: config.trustedOrigins,
    remoteRelayUrl: config.remoteRelayUrl,
    appOrigin: config.appOrigin,
    rpId: config.rpId,
  })
  const ipc = await startOwnerIpcServer(
    config.dataRoot,
    createOwnerIpcManagementDispatcher({ localManagement: runtime.localManagement }),
    OWNER_IPC_MANAGEMENT_COMMANDS,
  )
  app.addHook('onClose', async () => ipc.close())
  app.addHook('onClose', () => runtime.shutdown())
  app.addHook('onListen', async () => ipc.markReady())
  await registerHealthRoutes(app, context)
  await registerOwnerWebSocket(app, { ...context, runtime })
  return app
}
