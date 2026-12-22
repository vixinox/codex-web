import * as React from 'react'

import { getOwnerBridge } from '@/lib/bridge/owner-runtime'
import { presentAppError } from '@/lib/errors/presentation'

type CodexStatus = {
  status: 'ready' | 'starting' | 'restarting' | 'stopped' | 'failed'
  activeTurns?: number
  error: string | null
}

export type WorkspaceRuntimeModel =
  | { status: 'started'; codex: CodexStatus }
  | { status: 'starting' }
  | { status: 'stopped' }
  | { status: 'error'; message: string }

export type CodexRuntimeErrorEvent = { id: number; message: string }

export type CodexRuntimeController = {
  model: WorkspaceRuntimeModel
  bootstrapping: boolean
  errorEvent: CodexRuntimeErrorEvent | null
  start: () => Promise<boolean>
  restart: () => Promise<boolean>
  refresh: () => Promise<void>
  reportUnavailable: () => void
}

const STATUS_POLL_MS = 1000

const fetchCodexStatus = (signal?: AbortSignal) =>
  getOwnerBridge().request<CodexStatus>('codex.status', undefined, { signal })
const startCodex = () =>
  getOwnerBridge().request<CodexStatus>('codex.start', undefined, { mutation: true })
const restartCodex = () =>
  getOwnerBridge().request<CodexStatus>('codex.restart', undefined, { mutation: true })

export function useCodexRuntimeController(ownerReady = true): CodexRuntimeController {
  const [model, setModel] = React.useState<WorkspaceRuntimeModel>({ status: 'starting' })
  const [bootstrapping, setBootstrapping] = React.useState(true)
  const [errorEvent, setErrorEvent] = React.useState<CodexRuntimeErrorEvent | null>(null)
  const modelRef = React.useRef(model)
  const errorIdRef = React.useRef(0)
  const lifecycleRequestRef = React.useRef<Promise<CodexStatus> | null>(null)
  const bootstrapStartedRef = React.useRef(false)

  const updateModel = React.useCallback((next: WorkspaceRuntimeModel) => {
    modelRef.current = next
    setModel(next)
  }, [])

  const emitError = React.useCallback((message: string) => {
    errorIdRef.current += 1
    setErrorEvent({ id: errorIdRef.current, message })
  }, [])

  const applyStatus = React.useCallback(
    (status: CodexStatus) => {
      if (status.status === 'ready') {
        updateModel({ status: 'started', codex: status })
        return true
      }
      if (status.status === 'starting' || status.status === 'restarting') {
        updateModel({ status: 'starting' })
        return false
      }
      const message = status.error ?? 'Installed Codex App Server is unavailable.'
      emitError(message)
      updateModel(
        status.status === 'stopped' ? { status: 'stopped' } : { status: 'error', message },
      )
      return false
    },
    [emitError, updateModel],
  )

  const waitForTerminalStatus = React.useCallback(async (signal?: AbortSignal) => {
    let status = await fetchCodexStatus(signal)
    while (status.status === 'starting' || status.status === 'restarting') {
      // oxlint-disable-next-line no-await-in-loop -- Wait for one authoritative status before polling again.
      await waitForPoll(signal)
      // oxlint-disable-next-line no-await-in-loop -- The previous status determines whether polling continues.
      status = await fetchCodexStatus(signal)
    }
    return status
  }, [])

  const runLifecycle = React.useCallback(
    async (request: () => Promise<CodexStatus>) => {
      if (lifecycleRequestRef.current)
        return lifecycleRequestRef.current.then(
          (status) => status.status === 'ready',
          () => false,
        )
      updateModel({ status: 'starting' })
      const lifecycleRequest = request()
      lifecycleRequestRef.current = lifecycleRequest
      void lifecycleRequest.then(
        () => {
          if (lifecycleRequestRef.current === lifecycleRequest) lifecycleRequestRef.current = null
          return undefined
        },
        () => {
          if (lifecycleRequestRef.current === lifecycleRequest) lifecycleRequestRef.current = null
          return undefined
        },
      )
      try {
        return applyStatus(await lifecycleRequest)
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return false
        const message = presentAppError(error, 'Could not connect to the server. Try again.')
        emitError(message)
        updateModel({ status: 'error', message })
        return false
      }
    },
    [applyStatus, emitError, updateModel],
  )

  const start = React.useCallback(() => runLifecycle(startCodex), [runLifecycle])
  const restart = React.useCallback(() => runLifecycle(restartCodex), [runLifecycle])

  const refresh = React.useCallback(async () => {
    try {
      applyStatus(await waitForTerminalStatus())
    } catch (error) {
      const message = presentAppError(error, 'Codex status is unavailable.')
      emitError(message)
      if (modelRef.current.status !== 'started') updateModel({ status: 'error', message })
    }
  }, [applyStatus, emitError, updateModel, waitForTerminalStatus])

  React.useEffect(() => {
    if (!ownerReady || bootstrapStartedRef.current) return undefined
    bootstrapStartedRef.current = true
    const controller = new AbortController()
    let disposed = false
    void fetchCodexStatus(controller.signal)
      .then(async (status) => {
        if (status.status === 'starting' || status.status === 'restarting')
          status = await waitForTerminalStatus(controller.signal)
        if (!disposed) applyStatus(status)
        return undefined
      })
      .catch((error: unknown) => {
        if (disposed || (error instanceof DOMException && error.name === 'AbortError')) return
        const message = presentAppError(error, 'Installed Codex App Server is unavailable.')
        emitError(message)
        if (modelRef.current.status !== 'started') updateModel({ status: 'error', message })
      })
      .finally(() => {
        if (!disposed) setBootstrapping(false)
      })
    return () => {
      disposed = true
      bootstrapStartedRef.current = false
      controller.abort()
    }
  }, [applyStatus, emitError, ownerReady, updateModel, waitForTerminalStatus])

  const reportUnavailable = React.useCallback(() => void refresh(), [refresh])

  return { model, bootstrapping, errorEvent, start, restart, refresh, reportUnavailable }
}

function waitForPoll(signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = window.setTimeout(resolve, STATUS_POLL_MS)
    signal?.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer)
        reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
  })
}
