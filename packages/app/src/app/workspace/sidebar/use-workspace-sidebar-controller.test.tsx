import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useWorkspaceSidebarController } from './use-workspace-sidebar-controller'

const bridge = vi.hoisted(() => ({
  fetchProjects: vi.fn(),
  createProject: vi.fn(),
  renameProject: vi.fn(),
  deleteProject: vi.fn(),
  fetchThreads: vi.fn(),
  archiveThread: vi.fn(),
  deleteThread: vi.fn(),
}))
const eventSource = vi.hoisted(() => ({
  current: null as { onEvent: (event: Event) => void } | null,
}))

const ownerBridge = vi.hoisted(() => ({ request: vi.fn(), openStream: vi.fn() }))

vi.mock('@/lib/bridge/owner-runtime', () => ({
  getOwnerBridge: () => ownerBridge,
}))

const runtime = {
  model: {
    status: 'started',
    codex: { status: 'ready', error: null },
  },
  reportUnavailable: vi.fn(),
} satisfies Parameters<typeof useWorkspaceSidebarController>[0]

function readyThreads(
  threads: Extract<
    ReturnType<typeof useWorkspaceSidebarController>['model'],
    { status: 'ready' }
  >['rootThreads'],
) {
  if (threads.status !== 'ready') throw new Error('Expected ready threads')
  return threads.items
}

function readyModel(model: ReturnType<typeof useWorkspaceSidebarController>['model']) {
  if (model.status !== 'ready') throw new Error('Expected ready sidebar')
  return model
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve
    reject = nextReject
  })
  return { promise, resolve, reject }
}

describe('useWorkspaceSidebarController optimistic mutations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    eventSource.current = null
    bridge.fetchProjects.mockResolvedValue([{ id: 'p1', name: 'One' }])
    bridge.fetchThreads.mockImplementation((projectId: string | null) =>
      Promise.resolve(
        projectId === null
          ? [{ id: 'root-1', projectId: null, title: 'Root', status: 'idle', updatedAt: 2 }]
          : [{ id: 't1', projectId: 'p1', title: 'Chat', status: 'idle', updatedAt: 1 }],
      ),
    )
    ownerBridge.request.mockImplementation((method, params, options) => {
      switch (method) {
        case 'projects.list':
          return bridge.fetchProjects(options?.signal)
        case 'projects.create':
          return bridge.createProject(params?.name, params?.path)
        case 'projects.rename':
          return bridge.renameProject(params?.projectId, params?.name)
        case 'projects.delete':
          return bridge.deleteProject(params?.projectId)
        case 'threads.list':
          return bridge.fetchThreads(params?.projectId, options?.signal, params?.archived)
        case 'threads.archive':
          return bridge.archiveThread(params?.projectId, params?.threadId)
        case 'threads.delete':
          return bridge.deleteThread(params?.projectId, params?.threadId)
        default:
          throw new Error(`Unexpected Owner method: ${method}`)
      }
    })
    ownerBridge.openStream.mockImplementation((_request, handlers) => {
      const subscription = {
        onEvent: (event: Event) =>
          handlers.onEvent({
            cursor: { epoch: 'workspace-epoch', sequence: 1 },
            event: {
              eventId: 1,
              type: `codex.${event.type}`,
              runtime: 'codex',
              createdAt: '2026-01-01T00:00:00.000Z',
              payload: {},
            },
          }),
      }
      eventSource.current = subscription
      return {
        streamId: 'workspace-stream',
        cancel: () => {
          if (eventSource.current === subscription) eventSource.current = null
        },
      }
    })
  })

  it('shows a project immediately and reconciles it with the server response', async () => {
    const request = deferred<{ id: string; name: string }>()
    bridge.createProject.mockReturnValue(request.promise)
    const { result } = renderHook(() => useWorkspaceSidebarController(runtime))
    await waitFor(() => expect(result.current.model.status).toBe('ready'))

    act(() => {
      void result.current.createProject('New project', 'C:/projects/new-project')
    })
    expect(result.current.model.status).toBe('ready')
    expect(readyModel(result.current.model).projects.at(-1)).toMatchObject({
      name: 'New project',
      pending: true,
    })

    await act(async () => {
      request.resolve({ id: 'p2', name: 'New project' })
      await request.promise
    })
    await waitFor(() =>
      expect(readyModel(result.current.model).projects.some(({ id }) => id === 'p2')).toBe(true),
    )
    expect(readyModel(result.current.model).projects.some(({ pending }) => pending)).toBe(false)
  })

  it('keeps a failed optimistic thread and deletes it locally', async () => {
    const { result } = renderHook(() => useWorkspaceSidebarController(runtime))
    await waitFor(() => expect(result.current.model.status).toBe('ready'))
    let id = ''
    act(() => {
      id = result.current.beginThreadCreation(null, 'First message')
    })
    expect(readyThreads(readyModel(result.current.model).rootThreads)[0]).toMatchObject({
      id,
      status: 'creating',
    })
    act(() => result.current.failThreadCreation(id, 'Could not start'))
    expect(readyThreads(readyModel(result.current.model).rootThreads)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id, status: 'systemError', isPlaceholder: true }),
      ]),
    )
    await act(async () => result.current.deleteThread(null, id))
    expect(readyModel(result.current.model).rootThreads).toMatchObject({
      items: [{ id: 'root-1' }],
    })
    expect(bridge.deleteThread).not.toHaveBeenCalled()
  })

  it('removes a thread optimistically and restores it when archiving fails', async () => {
    const request = deferred<void>()
    bridge.archiveThread.mockReturnValue(request.promise)
    const { result } = renderHook(() => useWorkspaceSidebarController(runtime))
    await waitFor(() =>
      expect(
        result.current.model.status === 'ready' &&
          readyModel(result.current.model).projects[0]?.threads.status === 'ready',
      ).toBe(true),
    )

    let operation!: Promise<void>
    act(() => {
      operation = result.current.archiveThread('p1', 't1')
    })
    expect(readyModel(result.current.model).projects[0]?.threads).toMatchObject({ items: [] })

    await act(async () => {
      request.reject(new Error('Archive failed'))
      await expect(operation).rejects.toThrow('Archive failed')
    })
    expect(readyModel(result.current.model).projects[0]?.threads).toMatchObject({
      items: [{ id: 't1', title: 'Chat' }],
    })
  })

  it('does not reorder threads when selecting one changes its server timestamp', async () => {
    bridge.fetchThreads.mockImplementation((projectId: string | null) =>
      Promise.resolve(
        projectId === null
          ? [
              { id: 'newer', projectId: null, title: 'Newer', status: 'idle', updatedAt: 20 },
              { id: 'older', projectId: null, title: 'Older', status: 'idle', updatedAt: 10 },
            ]
          : [],
      ),
    )
    const { result } = renderHook(() => useWorkspaceSidebarController(runtime))
    await waitFor(() =>
      expect(
        result.current.model.status === 'ready' &&
          readyModel(result.current.model).rootThreads.status === 'ready' &&
          readyThreads(readyModel(result.current.model).rootThreads).map(({ id }) => id),
      ).toEqual(['newer', 'older']),
    )

    bridge.fetchThreads.mockImplementation((projectId: string | null) =>
      Promise.resolve(
        projectId === null
          ? [
              { id: 'older', projectId: null, title: 'Older', status: 'idle', updatedAt: 30 },
              { id: 'newer', projectId: null, title: 'Newer', status: 'idle', updatedAt: 20 },
            ]
          : [],
      ),
    )
    act(() => result.current.retryRootThreads())

    await waitFor(() => expect(readyModel(result.current.model).rootThreads.status).toBe('ready'))
    expect(result.current.model).toMatchObject({
      rootThreads: { items: [{ id: 'newer' }, { id: 'older' }] },
    })
  })

  it('uses the initial server order instead of sorting timestamps', async () => {
    bridge.fetchThreads.mockImplementation((projectId: string | null) =>
      Promise.resolve(
        projectId === null
          ? [
              { id: 'first', projectId: null, title: 'First', status: 'idle', updatedAt: 1 },
              { id: 'second', projectId: null, title: 'Second', status: 'idle', updatedAt: 2 },
            ]
          : [],
      ),
    )
    const { result } = renderHook(() => useWorkspaceSidebarController(runtime))

    await waitFor(() => expect(rootThreadIds(result.current.model)).toEqual(['first', 'second']))
  })

  it('promotes only through the explicit controller action, not busy-state hydration', async () => {
    bridge.fetchThreads.mockImplementation((projectId: string | null) =>
      Promise.resolve(
        projectId === null
          ? [
              { id: 'first', projectId: null, title: 'First', status: 'idle', updatedAt: 2 },
              { id: 'second', projectId: null, title: 'Second', status: 'idle', updatedAt: 1 },
            ]
          : [],
      ),
    )
    const { result, rerender } = renderHook(
      ({ active }) => useWorkspaceSidebarController(runtime, active),
      {
        initialProps: {
          active: { projectId: null, threadId: 'second', isBusy: false },
        },
      },
    )
    await waitFor(() => expect(rootThreadIds(result.current.model)).toEqual(['first', 'second']))

    rerender({ active: { projectId: null, threadId: 'second', isBusy: true } })
    await waitFor(() => expect(bridge.fetchThreads).toHaveBeenCalledTimes(3))
    expect(rootThreadIds(result.current.model)).toEqual(['first', 'second'])

    act(() => result.current.promoteThread(null, 'second'))
    expect(rootThreadIds(result.current.model)).toEqual(['second', 'first'])
  })

  it('keeps a promoted new thread first when it arrives in a later refresh', async () => {
    const rootItems = [
      { id: 'first', projectId: null, title: 'First', status: 'idle', updatedAt: 2 },
      { id: 'second', projectId: null, title: 'Second', status: 'idle', updatedAt: 1 },
    ]
    bridge.fetchThreads.mockImplementation((projectId: string | null) =>
      Promise.resolve(projectId === null ? rootItems : []),
    )
    const { result } = renderHook(() => useWorkspaceSidebarController(runtime))
    await waitFor(() => expect(rootThreadIds(result.current.model)).toEqual(['first', 'second']))

    act(() => result.current.promoteThread(null, 'new'))
    rootItems.unshift({
      id: 'new',
      projectId: null,
      title: 'New',
      status: 'active',
      updatedAt: 3,
    })
    act(() => result.current.retryRootThreads())

    await waitFor(() =>
      expect(rootThreadIds(result.current.model)).toEqual(['new', 'first', 'second']),
    )
  })

  it('promotes a project thread without changing root-thread order', async () => {
    bridge.fetchThreads.mockImplementation((projectId: string | null) =>
      Promise.resolve(
        projectId === null
          ? [
              { id: 'root-1', projectId: null, title: 'Root 1', status: 'idle', updatedAt: 2 },
              { id: 'root-2', projectId: null, title: 'Root 2', status: 'idle', updatedAt: 1 },
            ]
          : [
              { id: 'project-1', projectId, title: 'Project 1', status: 'idle', updatedAt: 2 },
              { id: 'project-2', projectId, title: 'Project 2', status: 'idle', updatedAt: 1 },
            ],
      ),
    )
    const { result } = renderHook(() => useWorkspaceSidebarController(runtime))
    await waitFor(() => expect(projectThreadIds(result.current.model, 'p1')).not.toBeNull())

    act(() => result.current.promoteThread('p1', 'project-2'))

    expect(projectThreadIds(result.current.model, 'p1')).toEqual(['project-2', 'project-1'])
    expect(rootThreadIds(result.current.model)).toEqual(['root-1', 'root-2'])
  })

  it('inserts externally discovered threads without reordering known threads', async () => {
    let rootItems = [
      { id: 'first', projectId: null, title: 'First', status: 'idle', updatedAt: 2 },
      { id: 'second', projectId: null, title: 'Second', status: 'idle', updatedAt: 1 },
    ]
    bridge.fetchThreads.mockImplementation((projectId: string | null) =>
      Promise.resolve(projectId === null ? rootItems : []),
    )
    const { result } = renderHook(() => useWorkspaceSidebarController(runtime))
    await waitFor(() => expect(rootThreadIds(result.current.model)).toEqual(['first', 'second']))

    rootItems = [
      { id: 'external', projectId: null, title: 'External', status: 'idle', updatedAt: 3 },
      rootItems[1],
      rootItems[0],
    ]
    act(() => result.current.retryRootThreads())

    await waitFor(() =>
      expect(rootThreadIds(result.current.model)).toEqual(['external', 'first', 'second']),
    )
  })

  it('restores an unarchived thread to the sidebar from an Owner lifecycle event', async () => {
    let rootThreads: Array<{
      id: string
      projectId: null
      title: string
      status: 'idle'
      updatedAt: number
    }> = []
    bridge.fetchThreads.mockImplementation((projectId: string | null) =>
      Promise.resolve(projectId === null ? rootThreads : []),
    )
    const { result } = renderHook(() => useWorkspaceSidebarController(runtime))
    await waitFor(() => expect(rootThreadIds(result.current.model)).toEqual([]))

    rootThreads = [
      {
        id: 'restored-thread',
        projectId: null,
        title: 'Restored chat',
        status: 'idle',
        updatedAt: 2,
      },
    ]
    act(() => eventSource.current?.onEvent(new Event('thread/unarchived')))

    await waitFor(() => expect(rootThreadIds(result.current.model)).toEqual(['restored-thread']))
  })
})

function rootThreadIds(model: ReturnType<typeof useWorkspaceSidebarController>['model']) {
  return model.status === 'ready' && model.rootThreads.status === 'ready'
    ? model.rootThreads.items.map(({ id }) => id)
    : null
}

function projectThreadIds(
  model: ReturnType<typeof useWorkspaceSidebarController>['model'],
  projectId: string,
) {
  if (model.status !== 'ready') return null
  const project = model.projects.find(({ id }) => id === projectId)
  return project?.threads.status === 'ready' ? project.threads.items.map(({ id }) => id) : null
}
