import {
  createOwnerApplicationServices,
  type OwnerApplicationServices,
} from '../owner/application-services.js'
import type { ServerConfig } from '../config.js'
import type { WorkspaceService } from '../workspace.js'
import type { CodexOwnerPort } from '../codex/owner-port.js'
import type { OwnerMethodContext, OwnerTransport, OwnerContext } from '../owner/session-runtime.js'
import type { CodexOwnerEvents } from '../codex/owner-port.js'
import { EventHub } from '../codex/event-hub.js'

export function unexpected(): never {
  throw new Error('Unexpected fixture dependency call')
}
export function serverConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    host: '127.0.0.1',
    port: 3000,
    trustedOrigins: [],
    dataRoot: 'synthetic',
    credentialEncryptionKey: 'synthetic-key',
    ...overrides,
  }
}
export function workspaceFixture(overrides: Partial<WorkspaceService> = {}): WorkspaceService {
  return {
    hasOwner: unexpected,
    createOwner: unexpected,
    getOnlyOwnerId: unexpected,
    getUserRoot: unexpected,
    listProjects: unexpected,
    listProjectLocations: unexpected,
    getProject: unexpected,
    createProject: unexpected,
    renameProject: unexpected,
    deleteProject: unexpected,
    listCredentials: unexpected,
    getCredential: unexpected,
    saveCredential: unexpected,
    testCredential: unexpected,
    getCurrentCredentialId: unexpected,
    setCurrentCredentialId: unexpected,
    deleteCredential: unexpected,
    ...overrides,
  }
}
export function codexFixture(overrides: Partial<CodexOwnerPort> = {}): CodexOwnerPort {
  return {
    events: new EventHub(),
    modelCatalog: unexpected,
    get: unexpected,
    getReady: unexpected,
    enqueueTurn: unexpected,
    cancelQueuedTurn: unexpected,
    respondToServerRequest: unexpected,
    getStatus: unexpected,
    ensureThread: unexpected,
    markThreadLoaded: unexpected,
    interruptTurn: unexpected,
    start: unexpected,
    restart: unexpected,
    markCredentialPending: unexpected,
    stop: unexpected,
    ...overrides,
  }
}
export function methodContext(
  input: Omit<Partial<OwnerMethodContext>, 'owner' | 'transport'> & {
    owner?: Partial<OwnerContext> | null
    transport?: Partial<OwnerTransport>
  } = {},
): OwnerMethodContext {
  const { owner, transport, ...rest } = input
  return {
    owner:
      owner === null
        ? null
        : {
            ownerId: 'owner',
            sessionId: 'session',
            clientId: 'client',
            connectionId: 'connection',
            transport: { kind: 'local' },
            ...owner,
          },
    connectionId: 'connection',
    requestId: 'request',
    signal: new AbortController().signal,
    authenticate: unexpected,
    unauthenticate: unexpected,
    transport: {
      kind: 'local',
      send: unexpected,
      close: unexpected,
      onMessage: unexpected,
      onClose: unexpected,
      ...transport,
    },
    ...rest,
  }
}

export function eventFixture(overrides: Partial<CodexOwnerEvents> = {}): CodexOwnerEvents {
  return {
    isHealthy: unexpected,
    threadHistory: unexpected,
    captureThreadSnapshot: unexpected,
    latestEventId: unexpected,
    isCursorExpired: unexpected,
    isCursorAhead: unexpected,
    subscribeFrom: unexpected,
    subscribe: unexpected,
    ...overrides,
  }
}
export function cliFixture(
  overrides: Partial<import('../owner/cli.js').OwnerCliServices['localManagement']> = {},
): import('../owner/cli.js').OwnerCliServices {
  return {
    localManagement: {
      enrollmentIssue: unexpected,
      listDevices: unexpected,
      revokeAllDevices: unexpected,
      revokeDevice: unexpected,
      ...overrides,
    },
  }
}

export function serviceFixture(
  overrides: Partial<OwnerApplicationServices> = {},
): OwnerApplicationServices {
  return {
    ...createOwnerApplicationServices(
      { workspace: workspaceFixture(), codex: codexFixture() },
      { trustedOrigins: [] },
    ),
    ...overrides,
  }
}
