import type { ServerConfig } from '../config.js'
import type { CodexOwnerPort } from '../codex/owner-port.js'
import type { OwnerConnector } from '../remote/connector.js'

export type AppDependencies = {
  ownerId: string
  codex: CodexOwnerPort
  remote?: OwnerConnector
}

export type RouteContext = {
  config: ServerConfig
  dependencies: AppDependencies
}
