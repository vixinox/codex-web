import { WorkspaceLayout } from './workspace-layout'
import { WorkspaceNavigation } from './navigation/workspace-navigation'
import { WorkspacePageContent } from './workspace-page-content'
import type { WorkspaceViewProps } from './workspace-view-props'

export function MobileWorkspaceView(props: WorkspaceViewProps) {
  return (
    <WorkspaceLayout
      sidebar={
        <div className="contents" inert={!props.connectionReady}>
          <WorkspaceNavigation
            route={props.route}
            runtime={props.runtime.model}
            controller={props.controller}
            actions={{ ...props.orchestration, startCodex: props.runtime.start }}
            isRemote={props.isRemote}
            variant="mobile"
          />
        </div>
      }
    >
      <WorkspacePageContent {...props} variant="mobile" />
    </WorkspaceLayout>
  )
}
