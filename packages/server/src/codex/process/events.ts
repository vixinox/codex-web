import { randomUUID } from 'node:crypto'
import type { EventIdentity, Interaction, InteractionOutcome } from '@codex-web/conversation'
import { toSourceId, toSourceEventId, toTurnId } from '@codex-web/conversation'
import {
  adaptCodexNotification,
  isCodexInteractionRequest,
  isFileChangeDecision,
} from '../conversation-adapter.js'
import { workspaceEvent } from '../domain-events.js'
import type { CodexRpcClient } from '../rpc-client.js'
import type { RequestId } from '../request-id.js'
import type { EventHub } from '../event-hub.js'
import { log } from '../../logger.js'
import { TurnProcesses } from './turn-processes.js'

type PendingServerRequest = {
  client: CodexRpcClient
  threadId: string
  rpcId: RequestId
  interaction: Interaction
  responseKind: 'commandApproval' | 'fileChangeApproval' | 'userInput'
}
type ActiveTurn = { client: CodexRpcClient; threadId: string; turnId: string }

function codexEventIdentity(): EventIdentity {
  return {
    sourceId: toSourceId('codex-app-server'),
    sourceEventId: toSourceEventId(randomUUID()),
    receivedAt: new Date().toISOString(),
  }
}

function interactionResponseOutcome(interaction: Interaction, result: unknown): InteractionOutcome {
  if (interaction.kind !== 'approval') {
    const answers =
      result && typeof result === 'object' && 'answers' in result ? result.answers : undefined
    return {
      kind: 'answers',
      answers: Object.fromEntries(
        answers && typeof answers === 'object'
          ? Object.entries(answers).flatMap(([key, entry]) =>
              entry &&
              typeof entry === 'object' &&
              'answers' in entry &&
              Array.isArray(entry.answers) &&
              entry.answers.every((answer: unknown) => typeof answer === 'string')
                ? [[key, entry.answers]]
                : [],
            )
          : [],
      ),
    }
  }
  const decision =
    result && typeof result === 'object' && 'decision' in result ? result.decision : result
  if (decision === 'accept' || decision === 'acceptForSession') return { kind: 'approved' }
  if (decision === 'decline') return { kind: 'rejected' }
  if (decision === 'cancel') return { kind: 'dismissed' }
  if (decision && typeof decision === 'object' && 'acceptWithExecpolicyAmendment' in decision)
    return { kind: 'approved' }
  return { kind: 'submitted', value: null }
}

/** Owns notification-derived activity and pending Interaction correlation. */
export class ProcessEvents {
  private readonly serverRequests = new Map<string, Map<RequestId, PendingServerRequest>>()
  private readonly activeTurnsByUser = new Map<string, Map<string, ActiveTurn>>()
  private readonly clients = new Map<string, CodexRpcClient>()
  private readonly turnProcesses = new TurnProcesses()
  private readonly events: EventHub
  constructor(events: EventHub) {
    this.events = events
  }
  activeCount(userId: string) {
    return this.activeTurnsByUser.get(userId)?.size ?? 0
  }
  detach(userId: string, client: CodexRpcClient) {
    this.expireServerRequests(userId, client)
    this.turnProcesses.clear(client)
    if (this.clients.get(userId) === client) this.clients.delete(userId)
  }
  cancelActiveTurns(userId: string) {
    for (const turn of this.activeTurnsByUser.get(userId)?.values() ?? [])
      void this.publishConversationChange(userId, turn.threadId, {
        type: 'turn.statusChanged',
        identity: codexEventIdentity(),
        turnId: toTurnId(turn.turnId),
        status: 'cancelled',
      })
    this.activeTurnsByUser.delete(userId)
  }

  failActiveTurns(userId: string, client: CodexRpcClient) {
    if (this.clients.get(userId) !== client) return
    this.turnProcesses.clear(client)
    const active = this.activeTurnsByUser.get(userId)
    for (const turn of active?.values() ?? []) {
      if (turn.client !== client) continue
      void this.publishConversationChange(userId, turn.threadId, {
        type: 'turn.statusChanged',
        identity: codexEventIdentity(),
        turnId: toTurnId(turn.turnId),
        status: 'failed',
      })
    }
    this.activeTurnsByUser.delete(userId)
    this.expireServerRequests(userId, client)
    if (this.clients.get(userId) === client) this.clients.delete(userId)
  }

  isTurnActive(userId: string, client: CodexRpcClient, threadId: string, turnId: string) {
    const turn = this.activeTurnsByUser.get(userId)?.get(turnId)
    return turn?.client === client && turn.threadId === threadId
  }

  interruptAccepted(userId: string, client: CodexRpcClient, threadId: string, turnId: string) {
    if (this.clients.get(userId) !== client) return Promise.resolve()
    return this.turnProcesses.accepted(client, threadId, turnId)
  }

  waitForCleanup(userId: string, client: CodexRpcClient, threadId: string, signal: AbortSignal) {
    if (this.clients.get(userId) !== client) throw new Error('Codex client changed')
    return this.turnProcesses.wait(client, threadId, signal)
  }
  trackInterrupt(client: CodexRpcClient, threadId: string, cleanup: Promise<void>) {
    return this.turnProcesses.track(client, threadId, cleanup)
  }

  invalidateThread(userId: string, threadId: string, client: CodexRpcClient) {
    if (this.clients.get(userId) !== client) return
    const active = this.activeTurnsByUser.get(userId)
    for (const [turnId, turn] of active ?? []) {
      if (turn.client === client && turn.threadId === threadId) active?.delete(turnId)
    }
  }
  attach(userId: string, client: CodexRpcClient, endpointHost: string) {
    this.clients.set(userId, client)
    const publishConversation = (
      threadId: string,
      method: string,
      params: Record<string, unknown>,
    ) => {
      const identity = codexEventIdentity()
      for (const change of adaptCodexNotification(method, { ...params, threadId }, identity))
        void this.publishConversationChange(userId, threadId, change)
    }
    client.onEvent((message) => {
      if (this.clients.get(userId) !== client) return
      const params = isRecord(message.params) ? message.params : undefined
      if (params) this.turnProcesses.observe(client, message.method, params)
      if (message.method === 'serverRequest/resolved') {
        const requests = this.serverRequests.get(userId)
        for (const [correlation, pending] of requests ?? []) {
          if (
            pending.client !== client ||
            pending.threadId !== params?.threadId ||
            pending.rpcId !== params?.requestId
          )
            continue
          requests?.delete(correlation)
          if (requests?.size === 0) this.serverRequests.delete(userId)
          this.finishInteraction(userId, pending, { kind: 'dismissed' })
          break
        }
        return
      }
      if (message.method === 'turn/failed') {
        const turn = isRecord(params?.turn) ? params?.turn : undefined
        const error = isRecord(turn?.error) ? turn?.error : undefined
        const messageText =
          typeof error?.message === 'string' ? error.message : 'Unknown turn error'
        log.error('codex.turn.failed', { messageLength: messageText.length })
      }
      if (message.method === 'error') {
        const error = isRecord(params?.error) ? params?.error : undefined
        const messageText =
          typeof error?.message === 'string' ? error.message : 'Unknown runtime error'
        const details = typeof error?.additionalDetails === 'string' ? error.additionalDetails : ''
        log.error('codex.runtime.error-event', {
          endpointHost: endpointHost,
          messageLength: messageText.length,
          detailsLength: details.length,
        })
      }
      const threadId = typeof params?.threadId === 'string' ? params.threadId : undefined
      const turn = isRecord(params?.turn) ? params?.turn : undefined
      const turnId =
        typeof turn?.id === 'string'
          ? turn.id
          : typeof params?.turnId === 'string'
            ? params.turnId
            : undefined
      if (threadId && turnId && typeof message.method === 'string') {
        const map = this.activeTurnsByUser.get(userId) ?? new Map<string, ActiveTurn>()
        if (message.method === 'turn/started') map.set(turnId, { client, threadId, turnId })
        if (message.method === 'turn/completed' || message.method === 'turn/failed') {
          map.delete(turnId)
          this.expireServerRequests(userId, client, { threadId, turnId })
        }
        this.activeTurnsByUser.set(userId, map)
      }
      const workspace = workspaceEvent(message)
      if (message.method === 'thread/closed') {
        const closedThreadId = typeof params?.threadId === 'string' ? params.threadId : undefined
        if (closedThreadId) this.invalidateThread(userId, closedThreadId, client)
      }
      if (message.method === 'thread/status/changed') {
        const status = params?.status
        const isNotLoaded =
          status && typeof status === 'object' && 'type' in status && status.type === 'notLoaded'
        if (isNotLoaded && typeof params?.threadId === 'string')
          this.invalidateThread(userId, params.threadId, client)
      }
      if (workspace)
        void this.events
          .publishDomain(userId, workspace)
          .catch(() => log.warn('codex.workspace.delivery-failed'))
      const conversationId =
        threadId ??
        (params?.thread &&
        typeof params.thread === 'object' &&
        'id' in params.thread &&
        typeof params.thread.id === 'string'
          ? params.thread.id
          : undefined)
      if (conversationId && typeof message.method === 'string')
        publishConversation(conversationId, message.method, params ?? {})
    })
    client.onRequest((message) => {
      if (this.clients.get(userId) !== client) return
      const requestId = message.id
      if (typeof requestId !== 'number' && typeof requestId !== 'string') return
      const method = message.method
      if (typeof method !== 'string' || !isCodexInteractionRequest(method)) {
        client.respondError(requestId, { code: -32601, message: 'Unsupported interaction request' })
        return
      }
      const params = isRecord(message.params) ? message.params : undefined
      const threadId = typeof params?.threadId === 'string' ? params.threadId : undefined
      if (!threadId) {
        client.respondError(requestId, { code: -32602, message: 'threadId is required' })
        return
      }
      const requests = this.serverRequests.get(userId) ?? new Map<RequestId, PendingServerRequest>()
      if (
        [...requests.values()].some(
          (pending) => pending.client === client && pending.rpcId === requestId,
        )
      )
        return
      const correlation = `interaction-${randomUUID()}`
      const [change] = adaptCodexNotification(
        method,
        {
          ...(isRecord(message.params) ? message.params : undefined),
          threadId,
          requestId: correlation,
        },
        codexEventIdentity(),
      )
      if (change?.type !== 'interaction.opened') {
        client.respondError(requestId, { code: -32602, message: 'Invalid interaction request' })
        return
      }
      requests.set(correlation, {
        client,
        threadId,
        rpcId: requestId,
        interaction: change.interaction,
        responseKind:
          method === 'item/fileChange/requestApproval'
            ? 'fileChangeApproval'
            : method === 'item/commandExecution/requestApproval'
              ? 'commandApproval'
              : 'userInput',
      })
      this.serverRequests.set(userId, requests)
      void this.publishConversationChange(userId, threadId, change)
    })
  }
  respondToServerRequest(userId: string, threadId: string, requestId: RequestId, result: unknown) {
    const requests = this.serverRequests.get(userId)
    const correlation = requests?.has(requestId)
      ? requestId
      : [...(requests ?? [])].find(([, entry]) => entry.interaction.id === requestId)?.[0]
    const pending = correlation === undefined ? undefined : requests?.get(correlation)
    if (!requests || !pending || pending.threadId !== threadId)
      throw new Error('Approval request not found')
    if (pending.responseKind === 'fileChangeApproval' && !isFileChangeDecision(result))
      throw new Error('Invalid file change approval decision')
    if (correlation !== undefined) requests.delete(correlation)
    if (requests.size === 0) this.serverRequests.delete(userId)
    try {
      const response =
        pending.responseKind === 'commandApproval' || pending.responseKind === 'fileChangeApproval'
          ? { decision: result }
          : result
      pending.client.respond(pending.rpcId, response)
    } catch {
      this.finishInteraction(userId, pending, 'expired')
      throw new Error('Codex RPC response failed')
    }
    this.finishInteraction(userId, pending, interactionResponseOutcome(pending.interaction, result))
    return pending.rpcId
  }

  private publishConversationChange(
    userId: string,
    conversationId: string,
    change: import('@codex-web/conversation').ConversationChange,
  ) {
    return this.events
      .publishConversationChange(userId, conversationId, change)
      .catch(() => log.warn('codex.conversation.delivery-failed'))
  }

  private finishInteraction(
    userId: string,
    pending: PendingServerRequest,
    result: InteractionOutcome | 'cancelled' | 'expired',
  ) {
    const identity = codexEventIdentity()
    const terminal = {
      identity,
      interactionId: pending.interaction.id,
      resolvedAt: identity.receivedAt,
    }
    void this.publishConversationChange(
      userId,
      pending.threadId,
      typeof result === 'string'
        ? { ...terminal, type: 'interaction.cancelled', status: result }
        : { ...terminal, type: 'interaction.resolved', outcome: result },
    )
  }

  expireServerRequests(
    userId: string,
    client: CodexRpcClient,
    turn?: Pick<ActiveTurn, 'threadId' | 'turnId'>,
  ) {
    const requests = this.serverRequests.get(userId)
    if (!requests) return
    for (const [correlation, pending] of requests) {
      if (pending.client !== client) continue
      if (
        turn &&
        (turn.threadId !== pending.threadId || turn.turnId !== pending.interaction.turnId)
      )
        continue
      requests.delete(correlation)
      this.finishInteraction(userId, pending, turn ? 'cancelled' : 'expired')
    }
    if (requests.size === 0) this.serverRequests.delete(userId)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
