import type { ServerConfig } from '../config.js'
import type { OwnerConnector } from '../remote/connector.js'
import { connectOwnerCli } from './cli-client.js'
import { runOwnerCliCommand } from './cli.js'

/** Show enrollment only in an interactive terminal; never send it to structured logs. */
export async function showStartupInvitation(
  config: Pick<ServerConfig, 'dataRoot' | 'remoteRelayUrl'>,
  connector: Pick<OwnerConnector, 'waitUntilConnected'>,
  io: Pick<typeof process, 'stdin' | 'stdout' | 'stderr'> = process,
  connect = connectOwnerCli,
) {
  if (!config.remoteRelayUrl || !io.stdout.isTTY || !io.stdin.isTTY) return
  io.stdout.write('Connecting remote workspace…\n')
  try {
    await connector.waitUntilConnected()
    const client = await connect(config)
    await runOwnerCliCommand({ kind: 'enrollment-issue' }, client, io)
    io.stdout.write('Need a new link? Run pnpm manage enrollment issue.\n')
  } catch {
    io.stderr.write(
      'Remote workspace is not ready. Owner keeps reconnecting unless the protocol is incompatible.\n' +
        'Local access remains available; run pnpm manage enrollment issue when connected.\n',
    )
  }
}
