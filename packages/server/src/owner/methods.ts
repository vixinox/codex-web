import type { OwnerApplicationServices } from './application-services.js'
import type { OwnerMethodRegistry } from './session-runtime.js'

export function createOwnerMethodRegistry(services: OwnerApplicationServices): OwnerMethodRegistry {
  return new Map([
    [
      'owner.remote.configuration.test',
      {
        access: 'local' as const,
        handle: (params, context) => services.remoteConfigurationTest(context, params),
      },
    ],
    [
      'owner.remote.configuration.read',
      {
        access: 'authenticated' as const,
        handle: (_params, context) => services.remoteConfigurationRead(context),
      },
    ],
    [
      'owner.remote.configuration.write',
      {
        access: 'local' as const,
        handle: (params, context) =>
          services.remoteConfigurationWrite(context, asRecord(params).configuration),
      },
    ],
    [
      'owner.status',
      {
        access: 'public' as const,
        handle: (_params, context) => services.ownerStatus(context),
      },
    ],
    [
      'owner.passkey.registration.options',
      {
        access: 'public' as const,
        handle: (params, context) => services.passkeyRegisterOptions(context, asRecord(params)),
      },
    ],
    [
      'owner.passkey.registration.verify',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.passkeyRegister(context, asRecord(params)),
      },
    ],
    [
      'owner.passkey.authentication.options',
      {
        access: 'public' as const,
        handle: (_params, context) => services.passkeyAuthenticationOptions(context),
      },
    ],
    [
      'owner.passkey.authentication.verify',
      {
        access: 'public' as const,
        handle: (params, context) => services.passkeyAuthenticate(context, asRecord(params)),
      },
    ],
    [
      'owner.enrollment.redeem',
      {
        access: 'public' as const,
        handle: (params, context) => services.enrollmentRedeem(context, asRecord(params)),
      },
    ],
    [
      'owner.enrollment.issue',
      {
        access: 'authenticated' as const,
        handle: (_params, context) => services.enrollmentIssue(context),
      },
    ],
    [
      'owner.enrollment.status',
      {
        access: 'authenticated' as const,
        handle: (_params, context) => services.enrollmentStatus(context),
      },
    ],
    [
      'owner.enrollment.cancel',
      {
        access: 'authenticated' as const,
        handle: (_params, context) => services.enrollmentCancel(context),
      },
    ],
    [
      'owner.security.status',
      {
        access: 'authenticated' as const,
        handle: (_params, context) => services.ownerSecurityStatus(context),
      },
    ],
    [
      'remote.devices.list',
      {
        access: 'authenticated' as const,
        handle: (_params, context) => services.remoteDevices(context),
      },
    ],
    [
      'remote.devices.revoke',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.remoteDeviceRevoke(context, asRecord(params)),
      },
    ],
    [
      'remote.devices.revokeAll',
      {
        access: 'authenticated' as const,
        handle: (_params, context) => services.remoteDevicesRevokeAll(context),
      },
    ],
    [
      'owner.session.close',
      {
        access: 'authenticated' as const,
        closeAfterResponse: true,
        handle: (_params, context) => services.sessionClose(context),
      },
    ],
    [
      'credentials.list',
      {
        access: 'authenticated' as const,
        handle: (_params, context) => services.credentialsList(context),
      },
    ],
    [
      'credentials.create',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.credentialCreate(context, asRecord(params)),
      },
    ],
    [
      'credentials.test',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.credentialTest(context, asRecord(params)),
      },
    ],
    [
      'credentials.select',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.credentialSelect(context, asRecord(params)),
      },
    ],
    [
      'credentials.delete',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.credentialDelete(context, asRecord(params)),
      },
    ],
    [
      'projects.list',
      {
        access: 'authenticated' as const,
        handle: (_params, context) => services.projectsList(context),
      },
    ],
    [
      'projects.create',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.projectCreate(context, asRecord(params)),
      },
    ],
    [
      'projects.rename',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.projectRename(context, asRecord(params)),
      },
    ],
    [
      'projects.delete',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.projectDelete(context, asRecord(params)),
      },
    ],
    [
      'codex.status',
      {
        access: 'authenticated' as const,
        handle: (_params, context) => services.codexStatus(context),
      },
    ],
    [
      'capabilities.list',
      {
        access: 'authenticated' as const,
        handle: (_params, context) => services.capabilitiesList(context),
      },
    ],
    [
      'configuration.contextWindow.read',
      {
        access: 'authenticated' as const,
        handle: (_params, context) => services.configurationContextWindowRead(context),
      },
    ],
    [
      'configuration.contextWindow.write',
      {
        access: 'authenticated' as const,
        handle: (params, context) =>
          services.configurationContextWindowWrite(context, asRecord(params)),
      },
    ],
    [
      'codex.start',
      {
        access: 'authenticated' as const,
        handle: (params, context) =>
          services.codexLifecycle(context, { operation: 'start', ...asRecord(params) }),
      },
    ],
    [
      'codex.restart',
      {
        access: 'authenticated' as const,
        handle: (params, context) =>
          services.codexLifecycle(context, { operation: 'restart', ...asRecord(params) }),
      },
    ],
    [
      'skills.list',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.skillsList(context, asRecord(params)),
      },
    ],
    [
      'threads.list',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.threadsList(context, asRecord(params)),
      },
    ],
    [
      'threads.create',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.threadsCreate(context, asRecord(params)),
      },
    ],
    [
      'threads.read',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.threadsRead(context, asRecord(params)),
      },
    ],
    [
      'conversation.command',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.conversationCommand(context, asRecord(params)),
      },
    ],
    [
      'threads.history.list',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.threadsHistoryList(context, asRecord(params)),
      },
    ],
    [
      'threads.history.items',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.threadsHistoryItems(context, asRecord(params)),
      },
    ],
    [
      'terminal.open',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.terminalOpen(context, asRecord(params)),
      },
    ],
    [
      'terminal.input',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.terminalInput(context, asRecord(params)),
      },
    ],
    [
      'terminal.resize',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.terminalResize(context, asRecord(params)),
      },
    ],
    [
      'terminal.close',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.terminalClose(context, asRecord(params)),
      },
    ],
    [
      'terminal.subscribe',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.terminalSubscribe(context, asRecord(params)),
      },
    ],
    [
      'threads.archive',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.threadsArchive(context, asRecord(params)),
      },
    ],
    [
      'threads.unarchive',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.threadsUnarchive(context, asRecord(params)),
      },
    ],
    [
      'threads.delete',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.threadsDelete(context, asRecord(params)),
      },
    ],
    [
      'threads.deleteAll',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.threadsDeleteAll(context, asRecord(params)),
      },
    ],
    [
      'events.subscribe',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.eventsSubscribe(context, asRecord(params)),
      },
    ],
    [
      'events.resume',
      {
        access: 'authenticated' as const,
        handle: (params, context) => services.eventsResume(context, asRecord(params)),
      },
    ],
    [
      'remote.status',
      {
        access: 'authenticated' as const,
        handle: (_params, context) => services.remoteStatus(context),
      },
    ],
  ])
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? isRecord(value)
      ? value
      : {}
    : {}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
