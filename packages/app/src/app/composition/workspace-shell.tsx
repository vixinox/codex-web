import * as React from 'react'
import { presentAppError } from '@/lib/errors/presentation'
import { DesktopWorkspaceView } from './desktop-workspace-view'
import { MobileWorkspaceView } from './mobile-workspace-view'
import type { WorkspaceViewProps } from './workspace-view-props'

import { useThreadPageController } from '@/app/chat/session/controllers/use-thread-page-controller'
import { ThreadSessionRegistryProvider } from '@/app/chat/session/state/thread-session-store'
import {
  useWorkspaceProjectRouteValidation,
  useWorkspaceRouteController,
} from '@/app/composition/routes/use-workspace-route-controller'
import type { CodexRuntimeController } from '@/app/workspace/runtime/use-codex-runtime-controller'
import {
  useWorkspaceSidebarController,
  type WorkspaceSidebarController,
} from '@/app/workspace/sidebar/use-workspace-sidebar-controller'
import { useWorkspaceOrchestration } from '@/app/workspace/use-workspace-orchestration'
import { ownerWorkspace } from '@/app/workspace/domain/owner-workspace'
import {
  composerCapabilitiesFromModels,
  type ComposerCapabilities,
} from '@/app/chat/composer/model/composer-capabilities'

export function WorkspaceShell({
  userId,
  runtime,
  isRemote,
  connectionReady = true,
  connectionEpoch = 0,
}: {
  userId: string
  runtime: CodexRuntimeController
  isRemote: boolean
  connectionReady?: boolean
  connectionEpoch?: number
}) {
  return (
    <ThreadSessionRegistryProvider userId={userId}>
      <WorkspaceShellContents
        userId={userId}
        runtime={runtime}
        isRemote={isRemote}
        connectionReady={connectionReady}
        connectionEpoch={connectionEpoch}
      />
    </ThreadSessionRegistryProvider>
  )
}

const DESKTOP_QUERY = '(min-width: 1280px)'

function subscribeToDesktopLayout(callback: () => void) {
  const query = window.matchMedia(DESKTOP_QUERY)
  query.addEventListener('change', callback)
  return () => query.removeEventListener('change', callback)
}

function desktopLayoutSnapshot() {
  return window.matchMedia(DESKTOP_QUERY).matches
}

function serverDesktopLayoutSnapshot() {
  return true
}

function WorkspaceShellContents({
  userId,
  runtime,
  isRemote,
  connectionReady,
  connectionEpoch,
}: {
  userId: string
  runtime: CodexRuntimeController
  isRemote: boolean
  connectionReady: boolean
  connectionEpoch: number
}) {
  const [capabilities, setCapabilities] = React.useState<ComposerCapabilities>()
  const [capabilitiesError, setCapabilitiesError] = React.useState<string | null>(null)
  const [capabilitiesRetry, setCapabilitiesRetry] = React.useState(0)
  const desktop = React.useSyncExternalStore(
    subscribeToDesktopLayout,
    desktopLayoutSnapshot,
    serverDesktopLayoutSnapshot,
  )
  const [panelOpen, setPanelOpen] = React.useState(false)
  const [terminalSelected, setTerminalSelected] = React.useState(false)
  React.useEffect(() => {
    if (!connectionReady || runtime.model.status !== 'started') return undefined
    const abort = new AbortController()
    setCapabilitiesError(null)
    void ownerWorkspace
      .capabilities(abort.signal)
      .then((catalog) => {
        if (!abort.signal.aborted)
          setCapabilities(
            composerCapabilitiesFromModels(catalog.models, 'full', {
              attachments: true,
              contextUsage: true,
            }),
          )
        return undefined
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted)
          setCapabilitiesError(presentAppError(error, 'Could not load model options.'))
      })
    return () => abort.abort()
  }, [runtime.model.status, connectionReady, connectionEpoch, capabilitiesRetry])
  const route = useWorkspaceRouteController()
  const controllerRef = React.useRef<WorkspaceSidebarController | null>(null)
  const orchestration = useWorkspaceOrchestration(controllerRef, route)
  const page = useThreadPageController({
    userId,
    target: route.pageTarget ?? {
      projectId: route.selection?.projectId ?? route.requestedProjectId,
      threadId: route.activeThreadId,
    },
    runtimeReady: runtime.model.status === 'started',
    runtimeStatus: runtime.model.status,
    connectionReady,
    connectionEpoch,
    onNavigateToThread: orchestration.onNavigateToThread,
    onTurnAccepted: orchestration.onTurnAccepted,
    onUnavailable: runtime.reportUnavailable,
    onThreadLifecycle: route.handleThreadLifecycle,
    onThreadCreationStart: (projectId, title) =>
      controllerRef.current?.beginThreadCreation(projectId, title) ?? '',
    onThreadCreationFailed: (id, message) => controllerRef.current?.failThreadCreation(id, message),
    onThreadCreationResolved: (id, projectId, threadId) =>
      controllerRef.current?.resolveThreadCreation(id, projectId, threadId),
    capabilities,
  })
  const activeThread =
    route.selection && page.model.status === 'ready'
      ? {
          projectId: route.selection.projectId,
          threadId: route.selection.threadId,
          isBusy: page.model.thread.isBusy,
        }
      : null
  const controller = useWorkspaceSidebarController(runtime, activeThread, connectionReady)
  React.useEffect(() => {
    controllerRef.current = controller
    return () => {
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [controller])
  const projectIds =
    controller.model.status === 'ready'
      ? controller.model.projects.map((project) => project.id)
      : null
  const selectedNewChatProjectId = useWorkspaceProjectRouteValidation(route, projectIds)
  const viewProps: WorkspaceViewProps = {
    route,
    runtime,
    page,
    controller,
    orchestration,
    selectedNewChatProjectId,
    capabilities,
    connectionReady,
    isRemote,
    panelOpen,
    onPanelOpenChange: setPanelOpen,
    terminalSelected,
    onTerminalSelect: () => setTerminalSelected(true),
  }

  return (
    <>
      {capabilitiesError ? (
        <div
          role="alert"
          className="fixed inset-x-0 top-0 z-40 flex items-center justify-center gap-3 bg-app-surface-raised px-4 py-2 text-sm text-destructive"
        >
          <span>{capabilitiesError}</span>
          <button
            type="button"
            className="underline"
            onClick={() => setCapabilitiesRetry((value) => value + 1)}
          >
            Retry model options
          </button>
        </div>
      ) : null}
      {desktop ? <DesktopWorkspaceView {...viewProps} /> : <MobileWorkspaceView {...viewProps} />}
    </>
  )
}
