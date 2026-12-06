import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ThreadAssets } from '@/app/chat/transcript/thread-assets'
import { ThreadEmptyState } from '@/app/chat/transcript/thread-empty-state'
import type { ThreadPageSession } from '@/app/chat/session/interface'

export function ThreadPageSurface({
  controller,
  onRetry,
}: {
  controller: ThreadPageSession
  onRetry?: () => void
}) {
  const { model, inputErrors, lockEpoch, session, compacting, pendingAccepted } = controller
  const hasRuntimeWarning = inputErrors.includes('CODEX_RUNTIME_WARNING')
  const hasEventErrors = inputErrors.some((code) => code !== 'CODEX_RUNTIME_WARNING')
  if (model.status === 'empty') return <ThreadEmptyState />
  if (model.status === 'error')
    return (
      <div className="mx-auto max-w-xl p-8">
        <Alert>
          <AlertDescription className="flex items-center justify-between gap-4">
            <span>{model.message}</span>
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    )
  if (!('thread' in model))
    return (
      <div role="status" className="p-8 text-center text-sm text-app-text-muted">
        Loading conversation…
      </div>
    )
  return (
    <section className="relative flex min-h-full flex-col" aria-label="Chat conversation">
      {controller.eventError ? (
        <div className="mx-auto mb-4 w-full max-w-3xl px-4" role="alert">
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-4">
              <span>{controller.eventError}</span>
              <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                Retry
              </Button>
            </AlertDescription>
          </Alert>
        </div>
      ) : null}
      {hasRuntimeWarning ? (
        <div className="mx-auto mb-4 w-full max-w-3xl px-4" role="status">
          <Alert>
            <AlertDescription>
              Codex reported a runtime warning. Check the Owner configuration and logs.
            </AlertDescription>
          </Alert>
        </div>
      ) : null}
      {hasEventErrors ? (
        <div className="mx-auto mb-4 w-full max-w-3xl px-4" role="alert">
          <Alert variant="destructive">
            <AlertDescription>Some Codex events could not be displayed.</AlertDescription>
          </Alert>
        </div>
      ) : null}
      <ThreadAssets
        thread={model.thread}
        session={session}
        lockEpoch={lockEpoch}
        compacting={compacting}
        pendingAccepted={pendingAccepted}
      />
    </section>
  )
}
