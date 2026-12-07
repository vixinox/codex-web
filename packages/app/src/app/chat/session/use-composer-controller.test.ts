import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { composerStore, type ComposerPreferences } from '@/app/chat/composer/state/composer-store'
import {
  composerCapabilitiesFromModels,
  EMPTY_OWNER_COMPOSER_CAPABILITIES,
} from '@/app/chat/composer/model/composer-capabilities'
import { useComposerController } from './controllers/use-composer-controller'
import type { ComposerHost, ComposerRuntimeAdapter } from './adapters/composer-adapter'

const skill = {
  path: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
  name: 'pdf',
  displayName: 'PDF',
  description: 'Create PDFs',
  scope: 'system' as const,
}
const testCapabilities = composerCapabilitiesFromModels(
  [
    { id: 'gpt-5.6-sol', displayName: '5.6 Sol', reasoningEfforts: ['low', 'medium', 'high'] },
    { id: 'gpt-5.6-terra', displayName: '5.6 Terra', reasoningEfforts: ['low', 'medium', 'high'] },
    { id: 'gpt-5.5', displayName: '5.5', reasoningEfforts: ['low', 'medium', 'high'] },
  ],
  'workspaceWrite',
  { attachments: false, contextUsage: true },
)

function createAdapter(overrides: Partial<ComposerRuntimeAdapter> = {}): ComposerRuntimeAdapter {
  return {
    capabilities: testCapabilities,
    selection: {
      read: () => ({ model: 'gpt-5.6-sol', effort: 'medium', collaborationMode: 'default' }),
      write: vi.fn(),
    },
    listSkills: vi.fn(async () => [skill]),
    threads: {
      listThreads: vi.fn(async () => []),
      createThread: vi.fn(async () => ({
        threadId: 'thread-1',
        turnId: 'turn-1',
        projectId: null,
      })),
      startTurn: vi.fn(async () => ({ turnId: 'turn-2' })),
      cancelTurn: vi.fn(async () => undefined),
      compactThread: vi.fn(async () => undefined),
      answerUserInput: vi.fn(async () => undefined),
    },
    ...overrides,
  }
}

describe('shared composer controller', () => {
  beforeEach(() => {
    composerStore.scopes = {}
  })

  it('keeps editing offline and blocks service actions until the current chat is synchronized', async () => {
    const adapter = createAdapter()
    const host: ComposerHost = {
      target: { projectId: null, threadId: 'thread-1' },
      onTurnAccepted: vi.fn(),
      activeTurnId: 'turn-1',
      queueContext: { healthy: false, blocked: false, nonSteerable: false, turns: [] },
    }
    const hook = renderHook(
      ({ ready }) =>
        useComposerController({
          userId: 'offline-user',
          adapter,
          host,
          runtimeReady: ready,
          working: false,
        }),
      { initialProps: { ready: false } },
    )
    try {
      act(() => hook.result.current.actions.setDraft('Edited offline'))
      await act(async () => {
        await hook.result.current.actions.submit('Edited offline')
        await hook.result.current.actions.stop?.()
        hook.result.current.actions.onCommand?.('compact')
      })
      expect(hook.result.current.viewModel.draft).toBe('Edited offline')
      expect(hook.result.current.viewModel.serviceUnavailable).toBe(true)
      expect(adapter.threads.startTurn).not.toHaveBeenCalled()
      expect(adapter.threads.cancelTurn).not.toHaveBeenCalled()
      expect(adapter.threads.compactThread).not.toHaveBeenCalled()
      hook.rerender({ ready: true })
      await act(async () => hook.result.current.actions.submit('Edited offline'))
      expect(adapter.threads.startTurn).not.toHaveBeenCalled()
      host.queueContext = { ...host.queueContext!, healthy: true }
      hook.rerender({ ready: true })
      expect(hook.result.current.viewModel.serviceUnavailable).toBe(false)
      await act(async () => hook.result.current.actions.submit('Edited offline'))
      expect(adapter.threads.startTurn).toHaveBeenCalledTimes(1)
      expect(hook.result.current.viewModel.draft).toBe('')
    } finally {
      hook.unmount()
    }
  })

  it('applies Thread settings that arrive before the model catalog', async () => {
    const adapter = createAdapter()
    const hook = renderHook(
      ({ capabilities }) =>
        useComposerController({
          userId: 'user-1',
          adapter,
          capabilities,
          host: { target: { projectId: null, threadId: 'thread-1' }, onTurnAccepted: vi.fn() },
          runtimeReady: true,
          working: false,
          threadSelection: { model: 'gpt-5.6-terra', reasoningEffort: 'high' },
        }),
      { initialProps: { capabilities: EMPTY_OWNER_COMPOSER_CAPABILITIES } },
    )
    try {
      hook.rerender({ capabilities: testCapabilities })
      await waitFor(() =>
        expect(hook.result.current.viewModel).toMatchObject({
          model: 'gpt-5.6-terra',
          effort: 'high',
        }),
      )
    } finally {
      hook.unmount()
    }
  })

  it('keeps preferences changed during a pending acceptance after reopening the Thread', async () => {
    let accept!: (value: { turnId: string }) => void
    let stored: ComposerPreferences = {
      model: 'gpt-5.6-sol',
      effort: 'medium',
      collaborationMode: 'default',
    }
    const adapter = createAdapter({
      selection: {
        read: () => stored,
        write: (_user, _target, value) => {
          stored = { ...value }
        },
      },
    })
    adapter.threads.startTurn = () =>
      new Promise((resolve) => {
        accept = resolve
      })
    const options = {
      userId: 'user-1',
      adapter,
      host: { target: { projectId: null, threadId: 'thread-1' }, onTurnAccepted: vi.fn() },
      runtimeReady: true,
      working: false,
      threadSelection: { model: 'gpt-5.6-sol', reasoningEffort: 'medium' },
    }
    const hook = renderHook(() => useComposerController(options))
    let sending!: Promise<void>
    act(() => {
      sending = hook.result.current.actions.submit('hello')
    })
    act(() => {
      hook.result.current.actions.setModel('gpt-5.5')
    })
    await act(async () => {
      accept({ turnId: 'turn-1' })
      await sending
    })
    expect(hook.result.current.viewModel.model).toBe('gpt-5.5')
    expect(stored.model).toBe('gpt-5.5')
    hook.unmount()
    composerStore.scopes = {}
    const reopened = renderHook(() => useComposerController(options))
    expect(reopened.result.current.viewModel.model).toBe('gpt-5.5')
  })

  it('creates a Thread through the injected adapter and never a fixed endpoint', async () => {
    const adapter = createAdapter()
    const onThreadCreated = vi.fn()
    const { result } = renderHook(() =>
      useComposerController({
        userId: 'user-1',
        adapter,
        host: {
          target: { projectId: null, threadId: null },
          onTurnAccepted: vi.fn(),
          onThreadCreated,
        },
        runtimeReady: true,
        working: false,
      }),
    )

    await waitFor(() => expect(result.current.viewModel.skills.status).toBe('ready'))
    await act(async () => result.current.actions.submit('Create a report.'))

    expect(adapter.threads.createThread).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Create a report.', skills: [] }),
      expect.any(AbortSignal),
    )
    expect(onThreadCreated).toHaveBeenCalledWith({
      projectId: null,
      threadId: 'thread-1',
      turnId: 'turn-1',
    })
    expect(result.current.viewModel.draft).toBe('')
  })

  it('carries the New Chat model and effort into the newly created Thread before navigation', async () => {
    let stored: ComposerPreferences = {
      model: 'gpt-5.6-sol',
      effort: 'medium',
      collaborationMode: 'default',
    }
    const adapter = createAdapter({
      selection: {
        read: () => ({ ...stored }),
        write: vi.fn((_userId, target, preferences) => {
          if (target.threadId) stored = { ...preferences }
        }),
      },
    })
    let rerender:
      | ((props: { threadId: string | null; model: 'gpt-5.6-sol'; effort: 'low' }) => void)
      | undefined
    const { result, rerender: rerenderHook } = renderHook(
      ({
        threadId,
        model,
        effort,
      }: {
        threadId: string | null
        model: 'gpt-5.6-sol'
        effort: 'low'
      }) => {
        rerender = (next) => rerenderHook(next)
        return useComposerController({
          userId: 'user-1',
          adapter,
          host: {
            target: { projectId: null, threadId },
            onTurnAccepted: vi.fn(),
            onThreadCreated: () =>
              rerender?.({ threadId: 'thread-1', model: 'gpt-5.6-sol', effort: 'low' }),
          },
          runtimeReady: true,
          working: false,
          threadSelection: threadId ? { model, reasoningEffort: effort } : undefined,
        })
      },
      { initialProps: { threadId: null, model: 'gpt-5.6-sol', effort: 'low' } },
    )

    act(() => {
      result.current.actions.setModel('gpt-5.6-terra')
      result.current.actions.setEffort('medium')
    })
    await waitFor(() => expect(result.current.viewModel.model).toBe('gpt-5.6-terra'))
    await act(async () => result.current.actions.submit('Use Terra.'))

    expect(adapter.threads.createThread).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'gpt-5.6-terra', reasoningEffort: 'medium' }),
      expect.any(AbortSignal),
    )
    await waitFor(() => expect(result.current.viewModel.model).toBe('gpt-5.6-terra'))
    expect(result.current.viewModel.effort).toBe('medium')
  })

  it('starts a Turn on an existing Thread and clears the submitted draft and skills', async () => {
    const adapter = createAdapter()
    const onTurnFollowed = vi.fn()
    const { result } = renderHook(() =>
      useComposerController({
        userId: 'user-1',
        adapter,
        host: {
          target: { projectId: null, threadId: 'thread-1' },
          activeTurnId: 'turn-1',
          onTurnAccepted: vi.fn(),
          onTurnFollowed,
        },
        runtimeReady: true,
        working: false,
      }),
    )

    await waitFor(() => expect(result.current.viewModel.skills.status).toBe('ready'))
    act(() => result.current.actions.setDraft('Continue.', [skill]))
    await waitFor(() => expect(result.current.viewModel.selectedSkills).toEqual([skill]))
    await act(async () => result.current.actions.submit('Continue.'))

    expect(adapter.threads.startTurn).toHaveBeenCalledWith(
      'thread-1',
      expect.objectContaining({ skills: [{ name: skill.name, path: skill.path }] }),
      expect.any(AbortSignal),
    )
    expect(onTurnFollowed).toHaveBeenCalledWith({
      projectId: null,
      threadId: 'thread-1',
      turnId: 'turn-2',
    })
    await waitFor(() => expect(result.current.viewModel.selectedSkills).toEqual([]))
  })

  it('cancels the working Turn through the composition when it owns the active Turn', async () => {
    const adapter = createAdapter()
    const cancelActiveTurn = vi.fn(async () => undefined)
    const onTurnCancelled = vi.fn()
    const { result } = renderHook(() =>
      useComposerController({
        userId: 'user-1',
        adapter,
        host: {
          target: { projectId: null, threadId: 'thread-1' },
          activeTurnId: 'turn-1',
          cancelActiveTurn,
          onTurnAccepted: vi.fn(),
          onTurnCancelled,
        },
        runtimeReady: true,
        working: true,
      }),
    )

    await act(async () => result.current.actions.stop?.())

    expect(cancelActiveTurn).toHaveBeenCalledOnce()
    expect(adapter.threads.cancelTurn).not.toHaveBeenCalled()
    expect(onTurnCancelled).toHaveBeenCalledOnce()
  })

  it('keeps New Chat and Thread state isolated per scope', async () => {
    const adapter = createAdapter()
    const { result, rerender } = renderHook(
      ({ threadId }: { threadId: string | null }) =>
        useComposerController({
          userId: 'user-1',
          adapter,
          host: { target: { projectId: null, threadId }, onTurnAccepted: vi.fn() },
          runtimeReady: true,
          working: false,
        }),
      { initialProps: { threadId: null as string | null } },
    )

    await waitFor(() => expect(result.current.viewModel.skills.status).toBe('ready'))
    act(() => result.current.actions.setDraft('new chat draft'))
    await waitFor(() => expect(result.current.viewModel.draft).toBe('new chat draft'))

    rerender({ threadId: 'thread-1' })
    await waitFor(() => expect(result.current.viewModel.draft).toBe(''))
    act(() => result.current.actions.setDraft('thread draft'))
    await waitFor(() => expect(result.current.viewModel.draft).toBe('thread draft'))

    rerender({ threadId: null })
    await waitFor(() => expect(result.current.viewModel.draft).toBe('new chat draft'))
  })

  it('syncs each Thread truth without overwriting a later manual selection from a stale snapshot', async () => {
    const adapter = createAdapter()
    const { result, rerender } = renderHook(
      ({ threadId, model, effort }) =>
        useComposerController({
          userId: 'user-1',
          adapter,
          host: { target: { projectId: null, threadId }, onTurnAccepted: vi.fn() },
          runtimeReady: true,
          working: false,
          threadSelection: { model, reasoningEffort: effort },
        }),
      {
        initialProps: {
          threadId: 'thread-a',
          model: 'gpt-5.6-terra',
          effort: 'low',
        },
      },
    )

    await waitFor(() => expect(result.current.viewModel.model).toBe('gpt-5.6-terra'))
    expect(result.current.viewModel.effort).toBe('low')

    act(() => result.current.actions.setModel('gpt-5.5'))
    await waitFor(() => expect(result.current.viewModel.model).toBe('gpt-5.5'))
    rerender({ threadId: 'thread-a', model: 'gpt-5.6-terra', effort: 'low' })
    expect(result.current.viewModel.model).toBe('gpt-5.5')

    rerender({ threadId: 'thread-b', model: 'gpt-5.6-terra', effort: 'medium' })
    await waitFor(() => expect(result.current.viewModel.model).toBe('gpt-5.6-terra'))
    expect(result.current.viewModel.effort).toBe('medium')

    rerender({ threadId: 'thread-a', model: 'gpt-5.6-terra', effort: 'low' })
    await waitFor(() => expect(result.current.viewModel.model).toBe('gpt-5.5'))
    expect(result.current.viewModel.effort).toBe('low')
  })

  it('keeps a manual Thread selection after visiting the New Chat scope', async () => {
    const adapter = createAdapter()
    const { result, rerender } = renderHook<
      ReturnType<typeof useComposerController>,
      { threadId: string | null; model?: string }
    >(
      ({ threadId, model }) =>
        useComposerController({
          userId: 'user-1',
          adapter,
          host: { target: { projectId: null, threadId }, onTurnAccepted: vi.fn() },
          runtimeReady: true,
          working: false,
          threadSelection: model ? { model } : undefined,
        }),
      {
        initialProps: { threadId: 'thread-a', model: 'gpt-5.6-terra' } satisfies {
          threadId: string | null
          model?: string
        },
      },
    )

    await waitFor(() => expect(result.current.viewModel.model).toBe('gpt-5.6-terra'))
    act(() => result.current.actions.setModel('gpt-5.5'))
    await waitFor(() => expect(result.current.viewModel.model).toBe('gpt-5.5'))

    rerender({ threadId: null, model: undefined })
    await waitFor(() => expect(result.current.viewModel.model).toBe('gpt-5.6-sol'))
    rerender({ threadId: 'thread-a', model: 'gpt-5.6-terra' })

    await waitFor(() => expect(result.current.viewModel.model).toBe('gpt-5.5'))
  })

  it('persists model and effort together after consecutive preference changes', async () => {
    const adapter = createAdapter()
    const { result } = renderHook(() =>
      useComposerController({
        userId: 'user-1',
        adapter,
        host: { target: { projectId: null, threadId: 'thread-1' }, onTurnAccepted: vi.fn() },
        runtimeReady: true,
        working: false,
      }),
    )

    act(() => {
      result.current.actions.setModel('gpt-5.5')
      result.current.actions.setEffort('high')
    })

    const selectionWrite = adapter.selection?.write
    expect(selectionWrite).toHaveBeenLastCalledWith(
      'user-1',
      { projectId: null, threadId: 'thread-1' },
      {
        model: 'gpt-5.5',
        effort: 'high',
        collaborationMode: 'default',
        overrides: { model: true, effort: true },
      },
    )
  })

  it('applies a settings event update without changing the other Thread preference', async () => {
    const adapter = createAdapter({
      capabilities: testCapabilities,
    })
    const { result, rerender } = renderHook(
      ({ model, effort }) =>
        useComposerController({
          userId: 'user-1',
          adapter,
          host: {
            target: { projectId: null, threadId: 'thread-1' },
            onTurnAccepted: vi.fn(),
          },
          runtimeReady: true,
          working: false,
          threadSelection: { model, reasoningEffort: effort },
        }),
      {
        initialProps: {
          model: 'gpt-5.6-sol',
          effort: 'medium',
        },
      },
    )

    await waitFor(() => expect(result.current.viewModel.effort).toBe('medium'))
    act(() => result.current.actions.setModel('gpt-5.5'))
    await waitFor(() => expect(result.current.viewModel.model).toBe('gpt-5.5'))
    rerender({ model: 'gpt-5.6-sol', effort: 'high' })
    await waitFor(() => expect(result.current.viewModel.effort).toBe('high'))
    expect(result.current.viewModel.model).toBe('gpt-5.5')
  })

  it('persists a changed server model for the current Thread', async () => {
    const adapter = createAdapter()
    const { result, rerender } = renderHook(
      ({ model }) =>
        useComposerController({
          userId: 'user-1',
          adapter,
          host: {
            target: { projectId: null, threadId: 'thread-1' },
            onTurnAccepted: vi.fn(),
          },
          runtimeReady: true,
          working: false,
          threadSelection: { model, reasoningEffort: 'medium' },
        }),
      { initialProps: { model: 'gpt-5.6-sol' } },
    )

    await waitFor(() => expect(result.current.viewModel.model).toBe('gpt-5.6-sol'))
    rerender({ model: 'gpt-5.6-terra' })

    await waitFor(() => expect(result.current.viewModel.model).toBe('gpt-5.6-terra'))
    const selectionWrite = adapter.selection?.write
    expect(selectionWrite).toHaveBeenLastCalledWith(
      'user-1',
      { projectId: null, threadId: 'thread-1' },
      { model: 'gpt-5.6-terra', effort: 'medium', collaborationMode: 'default' },
    )
  })

  it('reports a rejected submission without clearing the draft', async () => {
    const failure = new Error('Selected skills are no longer available')
    const adapter = createAdapter({
      threads: {
        ...createAdapter().threads,
        createThread: vi.fn(async () => {
          throw failure
        }),
      },
    })
    const onError = vi.fn()
    const { result } = renderHook(() =>
      useComposerController({
        userId: 'user-1',
        adapter,
        host: {
          target: { projectId: null, threadId: null },
          onTurnAccepted: vi.fn(),
          onError,
        },
        runtimeReady: true,
        working: false,
      }),
    )

    await waitFor(() => expect(result.current.viewModel.skills.status).toBe('ready'))
    act(() => result.current.actions.setDraft('Create a report.', [skill]))
    await act(async () => result.current.actions.submit('Create a report.'))

    expect(result.current.viewModel.draft).toBe('Create a report.')
    expect(result.current.viewModel.error).toBeTruthy()
    expect(onError).toHaveBeenCalledWith(result.current.viewModel.error)
  })

  it('accepts a queue before compact RPC settles and isolates a late failure from another thread', async () => {
    let rejectCompact!: (error: Error) => void
    const adapter = createAdapter()
    adapter.threads.compactThread = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectCompact = reject
        }),
    )
    const { result, rerender } = renderHook(
      ({ threadId }) =>
        useComposerController({
          userId: 'user-1',
          adapter,
          host: {
            target: { projectId: null, threadId },
            onTurnAccepted: vi.fn(),
            queueContext: { healthy: true, blocked: false, nonSteerable: false, turns: [] },
          },
          working: false,
          runtimeReady: true,
        }),
      { initialProps: { threadId: 'thread-1' } },
    )
    act(() => {
      result.current.actions.onCommand?.('compact')
      result.current.actions.onCommand?.('compact')
    })
    expect(adapter.threads.compactThread).toHaveBeenCalledTimes(1)
    act(() => result.current.actions.setDraft('After compact', [skill]))
    await act(async () => result.current.actions.submit('After compact', [skill]))
    expect(result.current.viewModel.queue?.text).toBe('After compact')
    expect(result.current.viewModel.queue?.canSteer).toBe(false)
    expect(adapter.threads.startTurn).not.toHaveBeenCalled()

    rerender({ threadId: 'thread-2' })
    expect(result.current.compacting).toBe(false)
    expect(result.current.viewModel.queue).toBeUndefined()
    act(() => result.current.actions.setDraft('Another thread'))
    await act(async () => rejectCompact(new Error('Compact rejected')))
    expect(result.current.viewModel.error).toBeNull()
    expect(result.current.viewModel.draft).toBe('Another thread')

    rerender({ threadId: 'thread-1' })
    expect(result.current.compacting).toBe(false)
    expect(result.current.viewModel.queue?.text).toBe('After compact')
    expect(result.current.viewModel.error).toBeTruthy()
    expect(adapter.threads.startTurn).not.toHaveBeenCalled()
  })

  it('follows a compact turn that completed while another thread was open', async () => {
    const adapter = createAdapter()
    const onTurnAccepted = vi.fn()
    const { result, rerender } = renderHook(
      ({ threadId, finished }: { threadId: string; finished: boolean }) =>
        useComposerController({
          userId: 'user-1',
          adapter,
          host: {
            target: { projectId: null, threadId },
            onTurnAccepted,
            queueContext: {
              healthy: true,
              blocked: false,
              nonSteerable: false,
              turns: finished ? [{ id: 'compact', status: 'completed', hasCompaction: true }] : [],
            },
          },
          runtimeReady: true,
          working: false,
        }),
      { initialProps: { threadId: 'thread-1', finished: false } },
    )
    await act(async () => result.current.actions.onCommand?.('compact'))
    act(() => result.current.actions.setDraft('Next'))
    await act(async () => result.current.actions.submit('Next'))
    rerender({ threadId: 'thread-2', finished: false })
    expect(result.current.viewModel.working).toBe(false)
    expect(adapter.threads.startTurn).not.toHaveBeenCalled()
    rerender({ threadId: 'thread-1', finished: true })
    await waitFor(() => expect(adapter.threads.startTurn).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(result.current.viewModel.queue).toBeUndefined())
    expect(result.current.compacting).toBe(false)
  })

  it('keeps queue dispatch feedback in the ordinary composer and preserves a newer draft', async () => {
    const adapter = createAdapter()
    adapter.threads.steerTurn = vi.fn(async () => ({ turnId: 'turn-1' }))
    let resolveStart!: (result: { turnId: string }) => void
    adapter.threads.startTurn = vi.fn(
      () =>
        new Promise<{ turnId: string }>((resolve) => {
          resolveStart = resolve
        }),
    )
    const onPendingChange = vi.fn()
    const host: ComposerHost = {
      target: { projectId: null, threadId: 'thread-1' },
      activeTurnId: 'turn-1',
      onTurnAccepted: vi.fn(),
      queueContext: {
        healthy: true,
        blocked: false,
        nonSteerable: true,
        turns: [{ id: 'turn-1', status: 'inProgress', hasCompaction: true }],
      },
    }
    const { result, rerender } = renderHook(
      ({ working }) =>
        useComposerController({
          userId: 'user-1',
          adapter,
          host: { ...host },
          runtimeReady: true,
          working,
          onPendingChange,
        }),
      { initialProps: { working: true } },
    )
    const attachment = { text: 'const x = 1', title: 'Example', lineCount: 1, characterCount: 11 }
    act(() => result.current.actions.setDraft('Queued', [skill]))
    await act(async () => result.current.actions.submit('Queued', [skill], [attachment]))
    await act(async () => result.current.actions.steerQueued?.())
    expect(adapter.threads.steerTurn).not.toHaveBeenCalled()
    act(() => result.current.actions.setDraft('New draft'))
    // A completed compaction item is insufficient while the enclosing turn still runs.
    rerender({ working: true })
    expect(adapter.threads.startTurn).not.toHaveBeenCalled()
    host.queueContext = {
      ...host.queueContext!,
      nonSteerable: false,
      turns: [{ id: 'turn-1', status: 'completed', hasCompaction: true }],
    }
    rerender({ working: false })
    expect(result.current.viewModel.queue).toBeUndefined()
    expect(result.current.viewModel.submitting).toBe(true)
    expect(onPendingChange).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'Queued',
        content: expect.arrayContaining([{ type: 'codeSnippet', ...attachment }]),
      }),
      expect.any(String),
    )
    await act(async () => result.current.actions.submit('New draft'))
    expect(adapter.threads.startTurn).toHaveBeenCalledTimes(1)
    await act(async () => resolveStart({ turnId: 'next' }))
    expect(result.current.viewModel.submitting).toBe(false)
    expect(result.current.viewModel.draft).toBe('New draft')
    expect(onPendingChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ accepted: true, nativeTurnId: 'next' }),
      expect.any(String),
    )
  })
})
