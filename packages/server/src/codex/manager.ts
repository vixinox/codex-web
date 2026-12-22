import type { CodexPaths } from './paths.js'
import type { CodexRpcClient } from './rpc-client.js'
import { EventHub } from './event-hub.js'
import { CodexStdioTransport } from './stdio-transport.js'
import type { RequestId } from './request-id.js'
import { TurnScheduler } from './turn-scheduler.js'
import { ThreadLoading } from './thread-loading.js'
import { projectModelCatalog, type RuntimeModel } from './model-catalog.js'
import { ProcessEvents } from './process/events.js'
import { startCodexProcess, type CodexTransportFactory } from './process/startup.js'
import type { CodexOwnerClient, CodexOwnerPort } from './owner-port.js'

export type CodexLifecycleStatus = 'stopped' | 'starting' | 'ready' | 'restarting' | 'failed'
export type CodexStatus = {
  status: CodexLifecycleStatus
  projectId: string | null
  activeTurns?: number
  error: string | null
}
export class CodexLifecycleError extends Error {
  readonly code: 'CODEX_START_REQUIRED' | 'CODEX_UNAVAILABLE'
  constructor(code: 'CODEX_START_REQUIRED' | 'CODEX_UNAVAILABLE', message: string) {
    super(message)
    this.code = code
  }
}

export class CodexManager implements CodexOwnerPort {
  readonly events = new EventHub()
  private readonly instances = new Map<string, Promise<CodexRpcClient>>()
  private readonly activeClients = new Map<string, CodexRpcClient>()
  private readonly turnScheduler = new TurnScheduler()
  private readonly processEvents = new ProcessEvents(this.events)
  private readonly lifecycle = new Map<string, CodexStatus>()
  private readonly loadedThreads = new ThreadLoading()
  private readonly stopping = new Set<CodexRpcClient>()
  private readonly stopTasks = new Map<string, Promise<void>>()

  private readonly paths: CodexPaths
  private readonly transportFactory: CodexTransportFactory

  constructor(
    paths: CodexPaths,
    transportFactory: CodexTransportFactory = (command, options) =>
      new CodexStdioTransport(command, options),
  ) {
    this.paths = paths
    this.transportFactory = transportFactory
  }

  get(userId: string): Promise<CodexRpcClient> {
    const stopping = this.stopTasks.get(userId)
    if (stopping) return stopping.then(() => this.get(userId))
    const existing = this.instances.get(userId)
    if (existing) return existing
    const status: CodexStatus = {
      status: 'starting',
      projectId: null,
      error: null,
    }
    this.lifecycle.set(userId, status)
    const starting = this.startProcess(userId).then(
      (client) => {
        if (this.instances.get(userId) === starting)
          this.lifecycle.set(userId, { ...status, status: 'ready' })
        return client
      },
      (error: unknown) => {
        if (this.instances.get(userId) === starting) {
          this.instances.delete(userId)
          this.lifecycle.set(userId, {
            ...status,
            status: 'failed',
            error: error instanceof Error ? error.message : 'Codex failed to start',
          })
        }
        throw error
      },
    )
    this.instances.set(userId, starting)
    return starting
  }

  getStatus(userId: string): CodexStatus {
    const current = this.lifecycle.get(userId) ?? {
      status: 'stopped' as const,
      projectId: null,
      error: null,
    }
    return {
      ...current,
      activeTurns: Math.max(
        this.turnScheduler.activeCount(userId),
        this.processEvents.activeCount(userId),
      ),
    }
  }

  async getReady(userId: string): Promise<CodexRpcClient> {
    const status = this.lifecycle.get(userId)
    const instance = this.instances.get(userId)
    if (!status || status.status === 'stopped')
      throw new CodexLifecycleError('CODEX_START_REQUIRED', 'Start Codex before using threads')
    if (!instance || status.status !== 'ready')
      throw new CodexLifecycleError(
        'CODEX_UNAVAILABLE',
        status.error ?? 'Codex App Server unavailable',
      )
    try {
      return await instance
    } catch {
      throw new CodexLifecycleError('CODEX_UNAVAILABLE', 'Codex App Server unavailable')
    }
  }

  async ensureStarted(userId: string): Promise<CodexRpcClient> {
    const client = await this.get(userId)
    if (this.activeClients.get(userId) !== client)
      throw new CodexLifecycleError('CODEX_UNAVAILABLE', 'Codex App Server unavailable')
    return client
  }

  async modelCatalog(userId: string, signal?: AbortSignal): Promise<RuntimeModel[]> {
    const client = await this.getReady(userId)
    return projectModelCatalog(
      await client.request('model/list', { limit: 100, includeHidden: false }, signal),
    )
  }

  async start(userId: string) {
    return this.get(userId)
  }

  async restart(userId: string) {
    await this.stop(userId)
    return this.get(userId)
  }

  stop(userId: string): Promise<void> {
    const current = this.stopTasks.get(userId)
    if (current) return current
    const stopping = this.stopProcess(userId).then(
      () => {
        this.stopTasks.delete(userId)
        return undefined
      },
      (error: unknown) => {
        this.lifecycle.set(userId, {
          ...this.getStatus(userId),
          status: 'failed',
          error: 'Codex process cleanup failed',
        })
        throw error
      },
    )
    this.stopTasks.set(userId, stopping)
    return stopping
  }

  private async stopProcess(userId: string) {
    const existing = this.instances.get(userId)
    if (!existing) return
    this.instances.delete(userId)
    const current = this.lifecycle.get(userId)
    this.lifecycle.set(userId, {
      status: 'stopped',
      projectId: current?.projectId ?? null,
      error: null,
    })
    this.turnScheduler.rejectUser(userId, new Error('Codex App Server stopped'))
    const activeClient = this.activeClients.get(userId)
    if (activeClient) this.processEvents.expireServerRequests(userId, activeClient)
    this.processEvents.cancelActiveTurns(userId)
    if (activeClient) this.loadedThreads.clear(activeClient)
    let client: CodexRpcClient
    try {
      client = await existing
    } catch {
      // A failed start has no client to stop; restart can continue with a clean slot.
      this.activeClients.delete(userId)
      return
    }
    if (this.activeClients.get(userId) === client) this.activeClients.delete(userId)
    this.processEvents.detach(userId, client)
    this.stopping.add(client)
    await client.stop()
  }

  markThreadLoaded(userId: string, threadId: string, expectedClient: CodexOwnerClient) {
    const client = this.activeClients.get(userId)
    if (!client || client !== expectedClient) throw new Error('Codex client changed')
    this.loadedThreads.mark(client, threadId)
  }

  async ensureThread(
    userId: string,
    threadId: string,
    signal?: AbortSignal,
    expectedClient?: CodexOwnerClient,
  ) {
    signal?.throwIfAborted()
    const client = await this.getReady(userId)
    if (expectedClient && client !== expectedClient) throw new Error('Codex client changed')
    await this.loadedThreads.ensure(client, threadId, signal)
    if (this.activeClients.get(userId) !== client) throw new Error('Codex client changed')
  }

  async shutdown() {
    this.turnScheduler.shutdown(new Error('Codex manager shut down'))
    for (const userId of this.instances.keys()) {
      // oxlint-disable-next-line no-await-in-loop
      await this.stop(userId)
    }
  }

  respondToServerRequest(userId: string, threadId: string, requestId: RequestId, result: unknown) {
    return this.processEvents.respondToServerRequest(userId, threadId, requestId, result)
  }

  enqueueTurn(
    userId: string,
    run: (signal: AbortSignal) => Promise<unknown>,
    timeoutMs = 120_000,
    taskId: string = crypto.randomUUID(),
    scope = '__global__',
    signal?: AbortSignal,
  ) {
    return this.turnScheduler.enqueue(
      userId,
      async (taskSignal) => {
        const client = this.activeClients.get(userId)
        if (client) await this.processEvents.waitForCleanup(userId, client, scope, taskSignal)
        return run(taskSignal)
      },
      timeoutMs,
      taskId,
      scope,
      signal,
    )
  }

  async interruptTurn(userId: string, threadId: string, turnId: string, signal?: AbortSignal) {
    const client = await this.getReady(userId)
    const active = this.processEvents.isTurnActive(userId, client, threadId, turnId)
    const request = client.request('turn/interrupt', { threadId, turnId }, signal)
    const cleanup = active
      ? this.processEvents.trackInterrupt(
          client,
          threadId,
          request.then(
            () => this.processEvents.interruptAccepted(userId, client, threadId, turnId),
            () => undefined,
          ),
        )
      : Promise.resolve()
    const result = await request
    await cleanup
    return result
  }

  cancelQueuedTurn(userId: string, taskId?: string) {
    return this.turnScheduler.cancel(userId, taskId)
  }

  private startProcess(userId: string) {
    return startCodexProcess({
      paths: this.paths,
      transportFactory: this.transportFactory,
      attach: (client) => {
        this.activeClients.set(userId, client)
        client.onEvent((message) => {
          if (this.activeClients.get(userId) !== client) return
          const params = isRecord(message.params) ? message.params : undefined
          if (
            message.method === 'thread/closed' ||
            message.method === 'thread/archived' ||
            message.method === 'thread/deleted' ||
            (message.method === 'thread/status/changed' &&
              isRecord(params?.status) &&
              params.status.type === 'notLoaded')
          ) {
            if (typeof params?.threadId === 'string')
              this.loadedThreads.invalidate(client, params.threadId)
          }
        })
        client.onClose((error) => {
          if (this.stopping.delete(client) || this.activeClients.get(userId) !== client) return
          this.processEvents.failActiveTurns(userId, client)
          this.processEvents.detach(userId, client)
          this.loadedThreads.clear(client)
          this.activeClients.delete(userId)
          if (this.getStatus(userId).status === 'starting') return
          this.instances.delete(userId)
          this.turnScheduler.rejectUser(userId, error)
          this.lifecycle.set(userId, {
            ...this.getStatus(userId),
            status: 'failed',
            error: 'Codex App Server exited',
          })
          // oxlint-disable-next-line promise/no-promise-in-callback -- Process exit is a callback, while cleanup is owned by CodexManager.
          void client.stop().catch(() => undefined)
        })
        this.processEvents.attach(userId, client)
      },
    })
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
