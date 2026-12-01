import * as React from 'react'
import type { HistoryTurnSummary } from '@codex-web/protocol/owner'
import { Button } from '@/components/ui/button'
import { useCanHover } from '@/lib/platform/browser/use-can-hover'
import { cn } from '@/lib/utils'
import { closedTurnNavigation, touchTurnNavigation, turnTickWidth } from './turn-navigation-state'

export function TurnNavigation({
  turns,
  visibleIds,
  bounds,
  loading,
  error,
  loadingTurnIds = [],
  turnErrors = {},
  onJump,
  onPreview,
  onRetry,
}: {
  turns: HistoryTurnSummary[]
  visibleIds: Set<string>
  bounds: { left: number; top: number; height: number } | null
  loading?: boolean
  error?: string
  loadingTurnIds?: string[]
  turnErrors?: Record<string, string>
  onJump: (id: string) => Promise<void>
  onPreview: (id: string) => void
  onRetry: () => void
}) {
  const canHover = useCanHover()
  const [selection, setSelection] = React.useState(closedTurnNavigation)
  const [jumping, setJumping] = React.useState(false)
  const [jumpError, setJumpError] = React.useState<string | null>(null)
  const root = React.useRef<HTMLElement>(null)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const selected = turns.findIndex((turn) => turn.id === selection.selectedId)
  const current = turns[selected]
  const close = React.useCallback(() => {
    setSelection(closedTurnNavigation)
    setJumpError(null)
  }, [])
  React.useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) close()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', key)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [close])
  React.useEffect(() => {
    if (selection.selectedId) onPreview(selection.selectedId)
  }, [onPreview, selection.selectedId])
  React.useEffect(() => {
    const id = selection.selectedId ?? [...visibleIds][0]
    if (!id) return
    const tick = root.current?.querySelector<HTMLElement>(`[data-nav-id="${CSS.escape(id)}"]`)
    const list = tick?.parentElement
    if (!tick || !list) return
    if (tick.offsetTop < list.scrollTop) list.scrollTop = tick.offsetTop
    else if (tick.offsetTop + tick.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = tick.offsetTop + tick.offsetHeight - list.clientHeight
  }, [selection.selectedId, visibleIds])
  if (turns.length < 3 || !bounds) return null
  const jump = async (id: string) => {
    setJumping(true)
    setJumpError(null)
    try {
      await onJump(id)
      close()
    } catch (failure) {
      setJumpError(failure instanceof Error ? failure.message : 'Could not jump to this turn.')
    } finally {
      setJumping(false)
    }
  }
  const select = (id: string) => {
    setJumpError(null)
    setSelection({ expanded: true, selectedId: id })
  }
  return (
    <nav
      ref={root}
      aria-label="Conversation turns"
      className="fixed z-20 flex items-center gap-3"
      style={{
        left: bounds.left + 4,
        top: bounds.top + bounds.height / 2,
        transform: 'translateY(-50%)',
      }}
      onPointerEnter={() => {
        if (timer.current) clearTimeout(timer.current)
      }}
      onPointerLeave={() => {
        if (canHover) timer.current = setTimeout(close, 160)
      }}
      onBlur={(event) => {
        if (canHover && !event.currentTarget.contains(event.relatedTarget)) close()
      }}
    >
      <div
        className={cn(
          'relative flex w-16 shrink-0 flex-col items-start overflow-x-hidden overflow-y-auto overscroll-contain py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
          selection.expanded && !canHover && 'rounded-lg bg-app-surface-overlay shadow-md',
        )}
        style={{ maxHeight: bounds.height * 0.6 }}
        onClick={() => {
          if (!canHover && !selection.expanded) setSelection({ expanded: true, selectedId: null })
        }}
      >
        {turns.map((turn, index) => {
          const active = selected >= 0 ? index === selected : visibleIds.has(turn.id)
          return (
            <button
              key={turn.id}
              type="button"
              data-nav-id={turn.id}
              aria-label={`Turn ${index + 1}: ${turn.userText || 'Message'}`}
              aria-current={active ? 'step' : undefined}
              className={cn(
                'flex w-full shrink-0 items-center justify-start px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring',
                canHover ? 'h-5' : selection.expanded ? 'h-11' : 'h-5',
              )}
              onPointerEnter={() => {
                if (canHover) select(turn.id)
              }}
              onFocus={() => {
                if (canHover) select(turn.id)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  void jump(turn.id)
                }
              }}
              onClick={(event) => {
                event.stopPropagation()
                if (canHover) {
                  select(turn.id)
                  void jump(turn.id)
                  return
                }
                const action = touchTurnNavigation(selection, turn.id)
                setSelection(action.state)
                if (action.jumpId) void jump(action.jumpId)
              }}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'h-0.5 shrink-0 rounded-full transition-[width,background-color] duration-160 motion-reduce:transition-none',
                  active ? 'bg-foreground' : 'bg-foreground/30',
                )}
                style={{
                  width: canHover
                    ? turnTickWidth(index, selected, false)
                    : selection.expanded
                      ? 28
                      : 24,
                }}
              />
            </button>
          )
        })}
        {loading ? (
          <span
            className="px-2 text-xs text-app-text-muted"
            role="status"
            aria-label="Loading turn directory"
          >
            …
          </span>
        ) : null}
        {error ? (
          <Button variant="ghost" size="sm" onClick={onRetry} aria-label="Retry turn directory">
            Retry
          </Button>
        ) : null}
      </div>
      {current ? (
        <div
          className="flex w-72 flex-col gap-2 rounded-xl border border-app-border bg-app-surface-overlay p-4 text-sm text-app-text shadow-lg"
          style={{ maxWidth: `max(0px, calc(100vw - ${bounds.left + 92}px))` }}
          role="dialog"
          aria-label={`Turn ${selected + 1} preview`}
        >
          <span className="text-xs text-app-text-muted">
            Turn {selected + 1}
            {current.status === 'inProgress' ? ' · Working' : ''}
          </span>
          {loadingTurnIds.includes(current.id) ? (
            <span role="status" className="text-xs text-app-text-muted">
              Loading preview…
            </span>
          ) : null}
          {turnErrors[current.id] ? (
            <div className="text-xs text-destructive" role="alert">
              {turnErrors[current.id]}
              <Button variant="ghost" size="sm" onClick={() => onPreview(current.id)}>
                Retry preview
              </Button>
            </div>
          ) : null}
          <button
            type="button"
            className="flex flex-col gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            disabled={jumping}
            onClick={() => void jump(current.id)}
          >
            <span className="line-clamp-3 font-medium whitespace-pre-wrap">
              {current.userText || 'Message'}
            </span>
            <span className="line-clamp-4 whitespace-pre-wrap text-app-text-muted">
              {current.assistantText ||
                (current.status === 'inProgress'
                  ? 'Response in progress…'
                  : 'No answer preview available.')}
            </span>
            <span className="text-xs text-app-text-muted">
              {jumping ? 'Loading turn…' : 'Jump to turn'}
            </span>
          </button>
          {jumpError ? (
            <p role="alert" className="text-xs text-destructive">
              {jumpError}
            </p>
          ) : null}
        </div>
      ) : null}
    </nav>
  )
}
