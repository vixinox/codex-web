import 'dotenv/config'

import { loadServerConfig } from '../config.js'
import { CodexManager } from '../codex/manager.js'
import { prepareWebDataRoot, resolveCodexPaths } from '../codex/paths.js'
import { createServerLogger, log, setServerLogger } from '../logger.js'
import { createNodeLogger } from '@codex-web/telemetry/node'
import { OwnerConnector } from '../remote/connector.js'
import { RemoteTrustStore } from '../remote/trust-store.js'
import { buildOwnerServer } from './app.js'
import { acquireOwnerInstanceLock } from './instance-lock.js'
import { ensureOwnerInitialized } from './owner-initialization.js'
import { showStartupInvitation } from './startup-invitation.js'
import { OwnerIdentityStore } from './owner-identity-store.js'

let remote: OwnerConnector | undefined
let instanceLock: Awaited<ReturnType<typeof acquireOwnerInstanceLock>> | undefined
let application: Awaited<ReturnType<typeof buildOwnerServer>> | undefined
let ownedCodex: CodexManager | undefined

try {
  try {
    setServerLogger(createServerLogger())
  } catch {
    setServerLogger(createNodeLogger({ level: 'info' }))
    log.error('telemetry.logger.configuration-failed')
    throw new Error('Server logger configuration failed')
  }
  const paths = resolveCodexPaths()
  const config = loadServerConfig(paths.webDataRoot)
  prepareWebDataRoot(paths.webDataRoot)
  instanceLock = await acquireOwnerInstanceLock(paths.webDataRoot)
  const trust = new RemoteTrustStore(paths.webDataRoot)
  await trust.load()
  const ownerId = await ensureOwnerInitialized(new OwnerIdentityStore(paths.webDataRoot))
  const codex = new CodexManager(paths)
  ownedCodex = codex
  await codex.ensureStarted(ownerId)
  const connector = new OwnerConnector(config, trust)
  remote = connector
  const app = await buildOwnerServer(
    config,
    {
      ownerId,
      codex,
      remote: connector,
    },
    paths.webDataRoot,
  )
  application = app
  app.addHook('onClose', async () => {
    try {
      await connector.stop()
    } finally {
      try {
        await codex.events.flush()
      } finally {
        try {
          await codex.shutdown()
        } finally {
          await instanceLock?.release()
        }
      }
    }
  })
  await connector.start()
  await app.listen({ host: config.host, port: config.port })
  log.info('owner.server.listening', { port: config.port })
  void showStartupInvitation(
    {
      webDataRoot: paths.webDataRoot,
      remoteRelayUrl: config.remoteRelayUrl,
    },
    connector,
  )
} catch (error) {
  log.error(
    'owner.server.startup-failed',
    {
      errorType:
        error instanceof Error
          ? error.name.replace(/[^A-Za-z0-9]/gu, '').slice(0, 48)
          : typeof error,
    },
    error,
  )
  if (application) {
    await application.close().catch(() => undefined)
  } else {
    await remote?.stop().catch(() => undefined)
    await ownedCodex?.shutdown().catch(() => undefined)
    await instanceLock?.release().catch(() => undefined)
  }
  process.exit(1)
}
