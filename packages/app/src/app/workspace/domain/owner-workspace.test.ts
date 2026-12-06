import { afterEach, describe, expect, it, vi } from 'vitest'

import { setOwnerBridge } from '@/lib/bridge/owner-runtime'
import { ownerWorkspace } from './owner-workspace'
import { ownerComposerAdapter } from '@/app/chat/session/adapters/owner-composer-adapter'
import type { StreamHandlers } from '@/lib/owner-ws/owner-runtime'

afterEach(() => setOwnerBridge(null))

describe('ownerWorkspace list adapters', () => {
  it('decodes workspace envelopes and only invalidates skills for a skills change or reset', async () => {
    const handlers: StreamHandlers[] = []
    const cancel = vi.fn()
    setOwnerBridge({
      request: () => {
        throw new Error('Unexpected request')
      },
      openStream(_request, nextHandlers) {
        handlers.push(nextHandlers)
        return { streamId: 'workspace', cancel }
      },
    })
    const events: string[] = []
    const skillsChanged = vi.fn()
    const stopWorkspace = ownerWorkspace.subscribeToEvents((event) => events.push(event.type))
    const stopSkills = ownerComposerAdapter.subscribeToSkillChanges?.(skillsChanged)
    try {
      for (const type of ['codex.thread/closed', 'codex.skills/changed']) {
        const value = {
          cursor: { epoch: 'epoch-1', sequence: 1 },
          event: {
            eventId: 1,
            type,
            runtime: 'codex',
            createdAt: '2026-01-01T00:00:00.000Z',
            payload: {},
          },
        }
        for (const handler of handlers) handler.onEvent(value)
      }
      for (const handler of handlers) handler.onEvent({ method: 'skills/changed' })
      expect(events).toEqual(['thread/closed', 'skills/changed'])
      expect(skillsChanged).toHaveBeenCalledTimes(1)
      for (const handler of handlers)
        handler.onEvent({
          method: 'events.reset',
          params: { cursor: { epoch: 'epoch-2', sequence: 0 }, reason: 'epoch_changed' },
        })
      expect(events.at(-1)).toBe('events.reset')
      expect(skillsChanged).toHaveBeenCalledTimes(2)
      await Promise.resolve()
      expect(handlers).toHaveLength(4)
    } finally {
      stopWorkspace()
      stopSkills?.()
    }
    expect(cancel).toHaveBeenCalledTimes(4)
  })

  it('maps the Owner projects response to its list', async () => {
    setOwnerBridge({
      request: vi.fn().mockResolvedValue({
        projects: [{ id: 'project-1', name: 'Workspace' }],
      }),
      openStream: () => ({ streamId: null, cancel: () => undefined }),
    })

    await expect(ownerWorkspace.projects.list()).resolves.toEqual([
      { id: 'project-1', name: 'Workspace' },
    ])
  })

  it('maps paged Owner thread results and preserves an explicit root project scope', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        kind: 'ok',
        data: [
          { id: 'thread-1', title: 'Chat 1', status: 'idle', updatedAt: 123, projectId: null },
        ],
        nextCursor: 'cursor-2',
      })
      .mockResolvedValueOnce({
        kind: 'ok',
        data: [
          { id: 'thread-2', title: 'Chat 2', status: 'idle', updatedAt: 122, projectId: null },
        ],
        nextCursor: null,
      })
    setOwnerBridge({
      request,
      openStream: () => ({ streamId: null, cancel: () => undefined }),
    })

    await expect(ownerWorkspace.threads.list(null, undefined, true)).resolves.toEqual([
      { id: 'thread-1', title: 'Chat 1', status: 'idle', updatedAt: 123, projectId: null },
      { id: 'thread-2', title: 'Chat 2', status: 'idle', updatedAt: 122, projectId: null },
    ])
    expect(request).toHaveBeenCalledWith(
      'threads.list',
      { projectId: null, archived: true, limit: 100 },
      { signal: undefined },
    )
    expect(request).toHaveBeenLastCalledWith(
      'threads.list',
      { projectId: null, archived: true, limit: 100, cursor: 'cursor-2' },
      { signal: undefined },
    )
  })
})
