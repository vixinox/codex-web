import * as React from 'react'
import { PanelRightCloseIcon, TerminalIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SidebarResizeHandle } from '@/components/shared/sidebar'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { TerminalView } from './terminal-view'

const WIDTH_KEY = 'codex-web.terminal-panel-width'
export function TerminalPanel({
  threadId,
  projectId,
  open,
  onClose,
  connectionReady = true,
  variant = 'responsive',
  selected: selectedProp,
  onSelect,
}: {
  threadId: string | null
  projectId: string | null
  open: boolean
  onClose: () => void
  connectionReady?: boolean
  variant?: 'responsive' | 'desktop' | 'mobile'
  selected?: boolean
  onSelect?: () => void
}) {
  const [localSelected, setLocalSelected] = React.useState(false)
  const selected = selectedProp ?? localSelected
  const [desktop, setDesktop] = React.useState(
    () =>
      variant === 'desktop' ||
      (variant === 'responsive' && window.matchMedia('(min-width: 1280px)').matches),
  )
  const [width, setWidth] = React.useState(() => {
    try {
      const stored = Number(localStorage.getItem(WIDTH_KEY))
      return stored >= 320 && stored <= 720 ? stored : 420
    } catch {
      return 420
    }
  })
  const [available, setAvailable] = React.useState(window.innerWidth)
  const panelRef = React.useRef<HTMLElement>(null)
  React.useEffect(() => {
    if (variant !== 'responsive') {
      setDesktop(variant === 'desktop')
      return undefined
    }
    const query = window.matchMedia('(min-width: 1280px)')
    const update = () => {
      setDesktop(query.matches)
      setAvailable(window.innerWidth)
    }
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [variant])
  React.useLayoutEffect(() => {
    const parent = panelRef.current?.parentElement
    if (!parent) return undefined
    const observer = new ResizeObserver(() => setAvailable(parent.clientWidth))
    observer.observe(parent)
    setAvailable(parent.clientWidth)
    return () => observer.disconnect()
  }, [desktop, open])
  const updateWidth = (next: number) => {
    setWidth(next)
    try {
      localStorage.setItem(WIDTH_KEY, String(next))
    } catch {
      /* Width persistence is optional. */
    }
  }
  const content =
    selected && threadId ? (
      <TerminalView threadId={threadId} projectId={projectId} connectionReady={connectionReady} />
    ) : (
      <div className="flex flex-1 items-center justify-center p-6">
        <Button
          variant="outline"
          disabled={!threadId || !connectionReady}
          onClick={() => {
            onSelect?.()
            if (selectedProp === undefined) setLocalSelected(true)
          }}
        >
          <TerminalIcon data-icon="inline-start" />
          Terminal
        </Button>
      </div>
    )
  if (desktop)
    return open ? (
      <aside
        aria-label="Terminal panel"
        className="relative flex min-h-0 shrink-0 flex-col border-l border-app-border bg-app-surface"
        ref={panelRef}
        style={{ width: Math.min(width, Math.max(320, available - 360)) }}
      >
        <SidebarResizeHandle
          width={width}
          onWidthChange={updateWidth}
          side="right"
          minWidth={320}
          maxWidth={Math.min(720, Math.max(320, available - 360))}
        />
        <div className="flex min-h-14 items-center justify-between border-b border-app-border px-3">
          <span className="text-sm font-medium">Terminal</span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close terminal panel"
            onClick={onClose}
          >
            <PanelRightCloseIcon />
          </Button>
        </div>
        {content}
      </aside>
    ) : null
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <SheetContent
        className="data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
        showCloseButton
      >
        <SheetHeader>
          <SheetTitle>Terminal</SheetTitle>
        </SheetHeader>
        {content}
      </SheetContent>
    </Sheet>
  )
}
