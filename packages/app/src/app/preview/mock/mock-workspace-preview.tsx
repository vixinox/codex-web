import { useEffect, useRef } from 'react'
import { ComposerInput } from '@/app/chat/composer/ui/composer-input'
import { EMPTY_OWNER_COMPOSER_CAPABILITIES } from '@/app/chat/composer/model/composer-capabilities'
import { ThreadAssets } from '@/app/chat/transcript/thread-assets'
import { WorkspaceSidebar } from '@/app/workspace/sidebar/workspace-sidebar'
import { DEFAULT_WORKSPACE_SIDEBAR_WIDTH } from '@/app/workspace/sidebar/sidebar-storage'
import { cn } from '@/lib/utils'
import {
  createMockComposerActions,
  createMockSidebarModel,
  createMockThread,
  MOCK_COMPOSER,
  MOCK_THREAD_ID,
} from './mock-data'

const MOCK_THREAD = createMockThread()
const MOCK_ACTIONS = createMockComposerActions(
  () => undefined,
  async () => undefined,
  () => undefined,
  () => undefined,
  () => undefined,
)

export function MockWorkspacePreview({
  className,
  isZh = false,
}: {
  className?: string
  isZh?: boolean
}) {
  const scrollContainerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0
    }
  }, [])

  return (
    <div
      className={cn(
        'relative min-h-[40rem] w-full max-w-7xl overflow-hidden rounded-3xl border bg-sidebar sm:aspect-16/10 sm:min-h-0',
        className,
      )}
    >
      <div className="absolute inset-0 flex min-w-0">
        <div inert className="hidden w-56 shrink-0 sm:flex xl:w-78">
          <WorkspaceSidebar
            model={createMockSidebarModel()}
            runtimeStatus="started"
            runtimeStatusLabel={isZh ? '示例：已启动' : 'Example: Started'}
            runtimeInteractive={false}
            activeThreadId={MOCK_THREAD_ID}
            settingsActive={false}
            newChatActive={false}
            onOpenSettings={() => {}}
            onStartCodex={async () => true}
            onOpenNewChat={() => undefined}
            onSelectThread={() => undefined}
            onSelectRootThread={() => undefined}
            onRetryProjects={() => undefined}
            onRetryThreads={() => undefined}
            onRetryRootThreads={() => undefined}
            onArchiveThread={async () => undefined}
            onOpenProjectChat={() => undefined}
            onCreateProject={async () => undefined}
            onRenameProject={async () => undefined}
            onDeleteProject={async () => undefined}
            persistUiState={false}
            sidebarWidth={DEFAULT_WORKSPACE_SIDEBAR_WIDTH}
            onSidebarWidthChange={() => undefined}
          />
        </div>
        <div className="flex min-w-0 flex-1 flex-col rounded-tl-3xl bg-app-surface">
          <header className="relative z-10 -mb-14 min-h-14 rounded-tl-3xl bg-linear-to-b from-app-surface from-80% to-transparent p-4 pb-6">
            <h3 className="max-w-[40ch] truncate font-medium">{MOCK_THREAD.title}</h3>
          </header>
          <div
            ref={scrollContainerRef}
            className="min-h-0 flex-1 scrollbar-gutter-stable overflow-auto"
          >
            <ThreadAssets
              thread={MOCK_THREAD}
              retryState={null}
              lockEpoch={0}
              compacting={false}
              initialScrollPosition="top"
            />
          </div>
          <div className="z-10 flex-none pb-4">
            <div className="relative z-10 -mt-14 flex-none bg-linear-to-t from-app-surface from-80% to-transparent">
              <div className="mx-auto w-full max-w-3xl">
                <ComposerInput
                  viewModel={MOCK_COMPOSER}
                  actions={MOCK_ACTIONS}
                  capabilities={EMPTY_OWNER_COMPOSER_CAPABILITIES}
                  disabled
                  placeholder={
                    isZh ? '示例预览，不可发送消息' : 'Example preview — sending is disabled'
                  }
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
