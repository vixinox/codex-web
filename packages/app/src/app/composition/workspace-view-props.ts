import type { ComposerCapabilities } from '@/app/chat/composer/model/composer-capabilities'
import type { ThreadPageSession } from '@/app/chat/session/interface'
import type { CodexRuntimeController } from '@/app/workspace/runtime/use-codex-runtime-controller'
import type { WorkspaceSidebarController } from '@/app/workspace/sidebar/use-workspace-sidebar-controller'
import type { WorkspaceOrchestration } from '@/app/workspace/use-workspace-orchestration'
import type { WorkspaceRouteController } from './routes/use-workspace-route-controller'

export type WorkspaceViewProps = {
  route: WorkspaceRouteController
  runtime: CodexRuntimeController
  page: ThreadPageSession
  controller: WorkspaceSidebarController
  orchestration: WorkspaceOrchestration
  selectedNewChatProjectId: string | null
  capabilities?: ComposerCapabilities
  connectionReady: boolean
  isRemote: boolean
  panelOpen: boolean
  onPanelOpenChange: (open: boolean) => void
  terminalSelected: boolean
  onTerminalSelect: () => void
}
