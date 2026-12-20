import { useLocation, useNavigate } from 'react-router'
import * as React from 'react'
import { PanelLeft } from 'lucide-react'

import { clearConnectionProfileSession } from '@/lib/remote/device-key-store'
import type { WorkspaceRouteController } from '@/app/composition/routes/use-workspace-route-controller'
import { WorkspaceSidebar } from '@/app/workspace/sidebar/workspace-sidebar'
import type { WorkspaceSidebarController } from '@/app/workspace/sidebar/use-workspace-sidebar-controller'
import type { CodexRuntimeController } from '@/app/workspace/runtime/use-codex-runtime-controller'
import type { WorkspaceOrchestration } from '@/app/workspace/use-workspace-orchestration'
import { SettingsSidebar } from './settings-sidebar'
import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from '@/components/ui/drawer'
import { Button } from '@/components/ui/button'
import { MobileNavigationCloseProvider } from './mobile-navigation-context'
import {
  readWorkspaceSidebarWidth,
  storeWorkspaceSidebarWidth,
} from '@/app/workspace/sidebar/sidebar-storage'

type WorkspaceNavigationActions = WorkspaceOrchestration & {
  startCodex: CodexRuntimeController['start']
}

export function MobileWorkspaceNavigation({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false)
  const location = useLocation()
  const locationRef = React.useRef(`${location.pathname}${location.search}${location.hash}`)
  const locationKey = `${location.pathname}${location.search}${location.hash}`

  React.useEffect(() => {
    if (locationRef.current === locationKey) return
    locationRef.current = locationKey
    if (open) setOpen(false)
  }, [locationKey, open])

  React.useEffect(() => {
    if (!open) return undefined
    const onPopState = () => setOpen(false)
    window.addEventListener('popstate', onPopState)
    return () => {
      window.removeEventListener('popstate', onPopState)
      if (window.history.state?.mobileNavigation) window.history.back()
    }
  }, [open])
  React.useEffect(() => {
    if (!open) return undefined
    window.history.pushState({ mobileNavigation: true }, '')
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])
  return (
    <>
      <div className="mobile-nav-trigger fixed top-2 left-3 z-30 xl:hidden">
        <Drawer open={open} onOpenChange={setOpen} swipeDirection="left">
          <DrawerTrigger
            render={
              <Button variant="ghost" aria-label="Open navigation" className="size-10">
                <PanelLeft className="size-5 text-app-text-muted" />
              </Button>
            }
          />
          <DrawerContent className="max-w-none bg-sidebar text-sidebar-foreground [--drawer-content-width:17rem]">
            <DrawerTitle className="sr-only">Workspace navigation</DrawerTitle>
            <div className="h-svh max-h-svh pt-[env(safe-area-inset-top)]">
              <MobileNavigationCloseProvider close={() => setOpen(false)}>
                {children}
              </MobileNavigationCloseProvider>
            </div>
          </DrawerContent>
        </Drawer>
      </div>
    </>
  )
}

export function DesktopWorkspaceNavigation({
  children,
  sidebarWidth,
}: {
  children: React.ReactNode
  sidebarWidth: number
}) {
  return (
    <aside className="hidden shrink-0 self-stretch xl:block" style={{ width: sidebarWidth }}>
      {children}
    </aside>
  )
}

export function WorkspaceNavigation({
  route,
  runtime,
  controller,
  actions,
  isRemote,
  variant = 'responsive',
}: {
  route: WorkspaceRouteController
  runtime: CodexRuntimeController['model']
  controller: WorkspaceSidebarController
  actions: WorkspaceNavigationActions
  isRemote: boolean
  variant?: 'responsive' | 'desktop' | 'mobile'
}) {
  const navigate = useNavigate()
  const [sidebarWidth, setSidebarWidth] = React.useState(readWorkspaceSidebarWidth)
  const handleSidebarWidthChange = React.useCallback((width: number) => {
    setSidebarWidth(width)
    storeWorkspaceSidebarWidth(width)
  }, [])
  const sidebarProps = {
    model: controller.model,
    runtimeStatus: runtime.status,
    onStartCodex: actions.startCodex,
    activeThreadId: route.activeThreadId,
    settingsActive: route.settingsActive,
    newChatActive: route.newChatActive,
    onOpenSettings: route.openSettings,
    onOpenNewChat: () => route.openNewChat(),
    ...(isRemote
      ? {
          onSignOut: async () => {
            const profileId = sessionStorage.getItem('codex-web:active-connection-profile')
            if (profileId) {
              await clearConnectionProfileSession(profileId).catch(() => undefined)
              sessionStorage.removeItem('codex-web:active-connection-profile')
            }
            void navigate('/login', { replace: true })
          },
        }
      : {}),
    onSelectThread: actions.selectThread,
    onSelectRootThread: actions.selectRootThread,
    onRetryProjects: controller.retryProjects,
    onRetryThreads: controller.retryThreads,
    onRetryRootThreads: controller.retryRootThreads,
    onArchiveThread: controller.archiveThread,
    onDeleteThread: controller.deleteThread,
    onOpenProjectChat: route.openNewChat,
    onCreateProject: actions.createProject,
    onRenameProject: actions.renameProject,
    onDeleteProject: actions.deleteProject,
    sidebarWidth,
    onSidebarWidthChange: handleSidebarWidthChange,
  }
  const content = route.settingsActive ? (
    <SettingsSidebar
      archivedActive={route.archivedChatsActive}
      connectionActive={route.connectionActive}
      sidebarWidth={sidebarWidth}
      onSidebarWidthChange={handleSidebarWidthChange}
      onBack={route.openApp}
      onGeneral={route.openSettings}
      onConnection={route.openConnection}
      onArchived={route.openArchivedChats}
    />
  ) : (
    <WorkspaceSidebar {...sidebarProps} />
  )

  if (variant === 'desktop')
    return (
      <DesktopWorkspaceNavigation sidebarWidth={sidebarWidth}>{content}</DesktopWorkspaceNavigation>
    )
  if (variant === 'mobile') return <MobileWorkspaceNavigation>{content}</MobileWorkspaceNavigation>
  return <MobileWorkspaceNavigation>{content}</MobileWorkspaceNavigation>
}
