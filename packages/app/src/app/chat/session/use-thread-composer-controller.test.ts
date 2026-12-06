import { ownerComposerAdapter } from './adapters/owner-composer-adapter'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createConversationSnapshot } from '@codex-web/conversation'
import { toConversationId } from '@codex-web/conversation'

const bridge = vi.hoisted(() => ({
  fetchSkills: vi.fn(),
  subscribeToEvents: vi.fn(),
  startThread: vi.fn(),
  startTurn: vi.fn(),
  fetchThread: vi.fn(),
  cancelTurn: vi.fn(),
  compactThread: vi.fn(),
  answerUserInput: vi.fn(),
}))

const ownerBridge = vi.hoisted(() => ({ request: vi.fn(), openStream: vi.fn() }))

vi.mock('@/lib/bridge/owner-runtime', () => ({
  getOwnerBridge: () => ownerBridge,
}))
vi.mock('./state/chat-selection-storage', () => ({
  readNewChatSelection: () => ({ model: 'gpt-5.6-sol', effort: 'medium' }),
  readThreadSelection: () => ({ model: 'gpt-5.6-sol', effort: 'medium' }),
  writeNewChatSelection: vi.fn(),
  writeThreadSelection: vi.fn(),
}))

import { composerStore } from '@/app/chat/composer/state/composer-store'
import { useThreadComposerController } from './controllers/use-thread-composer-controller'

const skill = {
  path: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
  name: 'pdf',
  displayName: 'PDF',
  description: 'Create PDFs',
  scope: 'system' as const,
}

const openedConversation = () => ({
  snapshot: createConversationSnapshot(toConversationId('thread-1')),
  watermark: { epoch: 'e1', sequence: 0 },
})

describe('thread composer skills controller', () => {
  beforeEach(() => {
    composerStore.scopes = {}
    vi.clearAllMocks()
    bridge.fetchSkills.mockResolvedValue([skill])
    bridge.subscribeToEvents.mockReturnValue(() => undefined)
    bridge.startThread.mockResolvedValue({
      projectId: null,
      threadId: 'thread-1',
      turnId: 'turn-1',
    })
    bridge.fetchThread.mockResolvedValue(openedConversation())
    ownerBridge.request.mockImplementation((method, params, options) => {
      switch (method) {
        case 'skills.list':
          return bridge.fetchSkills(params?.projectId, options?.signal)
        case 'threads.create':
          return bridge.startThread(params, options?.signal)
        case 'conversation.command': {
          switch (params.type) {
            case 'turn.start': {
              const { type: _type, conversationId, input, ...settings } = params
              return bridge.startTurn(
                conversationId,
                { ...settings, text: input[0].text },
                options?.signal,
              )
            }
            case 'turn.cancel':
              return bridge.cancelTurn(params.conversationId, params.turnId)
            case 'conversation.compact':
              return bridge.compactThread(params.conversationId)
            case 'interaction.respond':
              return bridge.answerUserInput(
                params.conversationId,
                params.interactionId,
                params.outcome.answers,
              )
            default:
              throw new Error(`Unexpected Conversation command: ${params.type}`)
          }
        }
        case 'threads.read':
          return bridge.fetchThread(params?.projectId, params?.threadId, options?.signal)
        default:
          throw new Error(`Unexpected Owner method: ${method}`)
      }
    })
    ownerBridge.openStream.mockImplementation((_request, handlers) => {
      const cancel = bridge.subscribeToEvents({
        onEvent: handlers.onEvent,
        onError: handlers.onError,
      })
      handlers.onOpen?.({
        subscriptionId: 'test-subscription',
        cursor: { epoch: 'e1', sequence: 0 },
      })
      return { streamId: 'test-stream', cancel: cancel ?? (() => undefined) }
    })
  })

  it('loads Skills, refreshes after skills/changed, and clears a successful selection', async () => {
    let onSkillsChanged: ((event: unknown) => void) | undefined
    bridge.subscribeToEvents.mockImplementation(({ onEvent }) => {
      onSkillsChanged = onEvent
      return () => undefined
    })
    const host = {
      target: { projectId: null, threadId: null },
      followTurn: vi.fn(),
      retry: vi.fn(),
      navigateToThread: vi.fn(),
      onTurnAccepted: vi.fn(),
    }
    const { result } = renderHook(() =>
      useThreadComposerController({ userId: 'user-1', host, runtimeReady: true, working: false }),
    )

    await waitFor(() => expect(result.current.viewModel.skills.status).toBe('ready'))
    act(() => result.current.actions.setDraft('Create a report.', [skill]))
    await waitFor(() => expect(result.current.viewModel.selectedSkills).toEqual([skill]))

    act(() =>
      onSkillsChanged?.({
        cursor: { epoch: 'e1', sequence: 1 },
        event: {
          eventId: 1,
          type: 'codex.skills/changed',
          runtime: 'codex',
          createdAt: '2026-01-01T00:00:00.000Z',
          payload: {},
        },
      }),
    )
    await waitFor(() => expect(bridge.fetchSkills).toHaveBeenCalledTimes(2))

    await act(async () => result.current.actions.submit('Create a report.'))
    expect(bridge.startThread).toHaveBeenCalledWith(
      expect.objectContaining({ skills: [{ name: skill.name, path: skill.path }] }),
      expect.any(AbortSignal),
    )
    await waitFor(() => expect(result.current.viewModel.selectedSkills).toEqual([]))
  })

  it('keeps the draft and Skill snapshot when submission is rejected', async () => {
    bridge.startThread.mockRejectedValue(new Error('Selected skills are no longer available'))
    const host = {
      target: { projectId: null, threadId: null },
      followTurn: vi.fn(),
      retry: vi.fn(),
      navigateToThread: vi.fn(),
      onTurnAccepted: vi.fn(),
    }
    const { result } = renderHook(() =>
      useThreadComposerController({ userId: 'user-1', host, runtimeReady: true, working: false }),
    )

    await waitFor(() => expect(result.current.viewModel.skills.status).toBe('ready'))
    act(() => result.current.actions.setDraft('Create a report.', [skill]))
    await act(async () => result.current.actions.submit('Create a report.', [skill]))

    expect(result.current.viewModel.draft).toBe('Create a report.')
    expect(result.current.viewModel.selectedSkills).toEqual([skill])
    expect(host.onTurnAccepted).not.toHaveBeenCalled()
  })

  it('reports an accepted turn exactly once before following it', async () => {
    bridge.startTurn.mockResolvedValue({ turnId: 'turn-2' })
    const calls: string[] = []
    const host = {
      target: { projectId: 'project-1', threadId: 'thread-1' },
      followTurn: vi.fn(() => calls.push('follow')),
      retry: vi.fn(),
      navigateToThread: vi.fn(),
      onTurnAccepted: vi.fn(() => calls.push('accepted')),
    }
    const { result } = renderHook(() =>
      useThreadComposerController({ userId: 'user-1', host, runtimeReady: true, working: false }),
    )

    await act(async () => result.current.actions.submit('Continue.'))

    expect(host.onTurnAccepted).toHaveBeenCalledOnce()
    expect(host.onTurnAccepted).toHaveBeenCalledWith({
      projectId: 'project-1',
      threadId: 'thread-1',
      turnId: 'turn-2',
    })
    expect(calls).toEqual(['accepted', 'follow'])
  })

  it('waits for a newly created thread before navigating to it', async () => {
    bridge.fetchThread
      .mockRejectedValueOnce({ status: 404 })
      .mockResolvedValueOnce(openedConversation())
    const host = {
      target: { projectId: null, threadId: null },
      followTurn: vi.fn(),
      retry: vi.fn(),
      navigateToThread: vi.fn(),
      onTurnAccepted: vi.fn(),
    }
    const { result } = renderHook(() =>
      useThreadComposerController({ userId: 'user-1', host, runtimeReady: true, working: false }),
    )

    await act(async () => result.current.actions.submit('Create a report.'))

    expect(bridge.fetchThread).toHaveBeenCalledTimes(2)
    expect(host.onTurnAccepted).toHaveBeenCalledWith({
      projectId: null,
      threadId: 'thread-1',
      turnId: 'turn-1',
    })
    expect(host.navigateToThread).toHaveBeenCalledWith({
      projectId: null,
      threadId: 'thread-1',
      turnId: 'turn-1',
    })
  })

  it('does not load Skills until Codex is ready', async () => {
    const host = {
      target: { projectId: null, threadId: null },
      followTurn: vi.fn(),
      retry: vi.fn(),
      navigateToThread: vi.fn(),
      onTurnAccepted: vi.fn(),
    }
    const { result, rerender } = renderHook(
      ({ runtimeReady }) =>
        useThreadComposerController({ userId: 'user-1', host, runtimeReady, working: false }),
      { initialProps: { runtimeReady: false } },
    )

    expect(bridge.fetchSkills).not.toHaveBeenCalled()
    expect(result.current.viewModel.skills).toEqual({ status: 'ready', items: [] })

    rerender({ runtimeReady: true })
    await waitFor(() => expect(bridge.fetchSkills).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(result.current.viewModel.skills.status).toBe('ready'))
  })
  it('queues one message while busy, preserves a second draft, and restores skills on edit', async () => {
    const host = {
      target: { projectId: null, threadId: 'thread-1' },
      activeTurnId: 'turn-1',
      followTurn: vi.fn(),
      retry: vi.fn(),
      navigateToThread: vi.fn(),
      onTurnAccepted: vi.fn(),
    }
    const { result } = renderHook(() =>
      useThreadComposerController({ userId: 'user-1', host, runtimeReady: true, working: true }),
    )
    act(() => result.current.actions.setDraft('Queued report', [skill]))
    await act(async () => result.current.actions.submit('Queued report', [skill]))
    expect(result.current.viewModel.queue?.text).toBe('Queued report')
    expect(result.current.viewModel.draft).toBe('')
    expect(bridge.startTurn).not.toHaveBeenCalled()
    act(() => result.current.actions.setDraft('Another draft'))
    await act(async () => result.current.actions.submit('Another draft'))
    act(() => result.current.actions.editQueued?.())
    expect(result.current.viewModel.draft).toBe('Another draft')
    expect(result.current.viewModel.queue?.text).toBe('Queued report')
    act(() => result.current.actions.setDraft(''))
    await act(async () => result.current.actions.editQueued?.())
    expect(result.current.viewModel.draft).toBe('Queued report')
    expect(result.current.viewModel.selectedSkills).toEqual([skill])
    expect(result.current.viewModel.queue).toBeUndefined()
  })

  it('queues during compact acceptance before events, then sends only after the compact turn completes', async () => {
    bridge.startTurn.mockResolvedValue({ turnId: 'next-turn' })
    const host = {
      target: { projectId: null, threadId: 'thread-1' },
      activeTurnId: null as string | null,
      queueContext: {
        healthy: true,
        blocked: false,
        nonSteerable: false,
        turns: [] as { id: string; status: string; hasCompaction?: boolean }[],
      },
      followTurn: vi.fn(),
      retry: vi.fn(),
      navigateToThread: vi.fn(),
      onTurnAccepted: vi.fn(),
    }
    const { result, rerender } = renderHook(
      ({ working }: { working: boolean }) =>
        useThreadComposerController({
          userId: 'user-1',
          host: { ...host },
          runtimeReady: true,
          working,
        }),
      { initialProps: { working: false } },
    )

    await act(async () => result.current.actions.onCommand?.('compact'))
    expect(bridge.compactThread).toHaveBeenCalledWith('thread-1')
    expect(result.current.viewModel.working).toBe(true)

    act(() => result.current.actions.setDraft('After compact'))
    await act(async () => result.current.actions.submit('After compact'))
    expect(result.current.viewModel.queue?.text).toBe('After compact')
    expect(bridge.startTurn).not.toHaveBeenCalled()

    host.activeTurnId = 'compact-turn'
    host.queueContext = {
      ...host.queueContext,
      nonSteerable: true,
      turns: [{ id: 'compact-turn', status: 'inProgress', hasCompaction: true }],
    }
    rerender({ working: true })
    expect(result.current.viewModel.queue?.canSteer).toBe(false)
    expect(bridge.startTurn).not.toHaveBeenCalled()

    host.activeTurnId = null
    host.queueContext = {
      ...host.queueContext,
      nonSteerable: false,
      turns: [{ id: 'compact-turn', status: 'completed', hasCompaction: true }],
    }
    rerender({ working: false })
    await waitFor(() => expect(result.current.viewModel.queue).toBeUndefined())
    expect(bridge.startTurn).toHaveBeenCalledWith(
      'thread-1',
      expect.objectContaining({ text: 'After compact' }),
      expect.any(AbortSignal),
    )
    expect(host.onTurnAccepted).toHaveBeenCalledWith({
      projectId: null,
      threadId: 'thread-1',
      turnId: 'next-turn',
    })
  })

  it('auto-dispatches once after completion and pauses uncertain failures without retry', async () => {
    bridge.startTurn.mockRejectedValue(new TypeError('Network lost'))
    const host = {
      target: { projectId: null, threadId: 'thread-1' },
      activeTurnId: 'turn-1',
      queueContext: {
        healthy: true,
        blocked: false,
        nonSteerable: false,
        turns: [{ id: 'turn-1', status: 'inProgress' }],
      },
      followTurn: vi.fn(),
      retry: vi.fn(),
      navigateToThread: vi.fn(),
      onTurnAccepted: vi.fn(),
    }
    const { result, rerender } = renderHook(
      ({ working }) =>
        useThreadComposerController({
          userId: 'user-1',
          host: { ...host },
          runtimeReady: true,
          working,
        }),
      { initialProps: { working: true } },
    )
    act(() => result.current.actions.setDraft('next'))
    await act(async () => result.current.actions.submit('next'))
    host.queueContext = { ...host.queueContext, turns: [{ id: 'turn-1', status: 'completed' }] }
    rerender({ working: false })
    await waitFor(() => expect(result.current.viewModel.error).toContain('may have been sent'))
    expect(bridge.startTurn).toHaveBeenCalledTimes(1)
    expect(result.current.viewModel.queue?.text).toBe('next')
    rerender({ working: false })
    expect(bridge.startTurn).toHaveBeenCalledTimes(1)
  })

  it('steers once with the bound turn and keeps drafts written after queueing', async () => {
    let finish!: (value: { turnId: string }) => void
    const steerTurn = vi.fn(
      () =>
        new Promise<{ turnId: string }>((resolve) => {
          finish = resolve
        }),
    )
    const adapter = {
      ...ownerComposerAdapter,
      threads: { ...ownerComposerAdapter.threads, steerTurn },
    }
    const host = {
      target: { projectId: null, threadId: 'thread-1' },
      activeTurnId: 'turn-1',
      queueContext: {
        healthy: true,
        blocked: false,
        nonSteerable: false,
        turns: [{ id: 'turn-1', status: 'inProgress' }],
      },
      followTurn: vi.fn(),
      retry: vi.fn(),
      navigateToThread: vi.fn(),
      onTurnAccepted: vi.fn(),
    }
    const { result } = renderHook(() =>
      useThreadComposerController({
        userId: 'user-1',
        host,
        adapter,
        runtimeReady: true,
        working: true,
      }),
    )
    act(() => result.current.actions.setDraft('adjust', [skill]))
    await act(async () => result.current.actions.submit('adjust', [skill]))
    let request!: Promise<void>
    act(() => {
      request = result.current.actions.steerQueued!()
    })
    await act(async () => result.current.actions.steerQueued!())
    act(() => result.current.actions.setDraft('new draft'))
    act(() => result.current.actions.deleteQueued?.())
    expect(result.current.viewModel.queue).toBeUndefined()
    expect(result.current.viewModel.submitting).toBe(true)
    await act(async () => {
      finish({ turnId: 'turn-1' })
      await request
    })
    expect(steerTurn).toHaveBeenCalledTimes(1)
    expect(steerTurn).toHaveBeenCalledWith(
      'thread-1',
      'turn-1',
      expect.objectContaining({ text: 'adjust', skills: [{ name: skill.name, path: skill.path }] }),
    )
    expect(result.current.viewModel.draft).toBe('new draft')
    expect(result.current.viewModel.queue).toBeUndefined()
    expect(host.onTurnAccepted).not.toHaveBeenCalled()
  })
})
