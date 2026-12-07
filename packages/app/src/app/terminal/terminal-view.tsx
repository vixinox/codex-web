import * as React from 'react'
import { Button } from '@/components/ui/button'
import { useTheme } from '@/components/shared/theme-provider'
import {
  closeTerminal,
  openTerminal,
  resizeTerminal,
  subscribeTerminal,
  terminalFor,
  writeTerminal,
} from './terminal-store'
import { terminalTheme } from './terminal-theme'
import type { Terminal } from '@xterm/xterm'
import type { FitAddon } from '@xterm/addon-fit'
import type { BrowserTerminal } from './terminal-store'
import '@xterm/xterm/css/xterm.css'

// Keep the emulator's screen/parser state with its page session while the panel is hidden.
const displays = new WeakMap<
  BrowserTerminal,
  { instance: Terminal; fit: FitAddon; processId?: string; inputEnabled: boolean }
>()

export function TerminalView({
  threadId,
  projectId,
  connectionReady = true,
}: {
  threadId: string
  projectId: string | null
  connectionReady?: boolean
}) {
  const entry = React.useMemo(() => terminalFor(threadId, projectId), [threadId, projectId])
  const state = React.useSyncExternalStore(
    (listener) => subscribeTerminal(entry, listener),
    () => entry.snapshot,
  )
  const container = React.useRef<HTMLDivElement>(null)
  const terminal = React.useRef<Terminal | null>(null)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const theme = useTheme()
  const connectionReadyRef = React.useRef(connectionReady)
  connectionReadyRef.current = connectionReady
  React.useEffect(() => {
    if (connectionReady && entry.snapshot.status === 'idle') void openTerminal(entry)
  }, [entry, connectionReady])
  React.useEffect(() => {
    const element = container.current
    if (!element) return undefined
    let disposed = false
    setLoadError(null)
    let cleanup = () => {}
    void Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')])
      .then(([{ Terminal: Xterm }, { FitAddon }]) => {
        if (disposed) return undefined
        let display = displays.get(entry)
        if (!display) {
          const instance = new Xterm({
            theme: terminalTheme(document.documentElement),
            fontSize: 13,
            scrollback: 5000,
            convertEol: false,
            cursorBlink: true,
            disableStdin: !connectionReadyRef.current,
          })
          const fit = new FitAddon()
          instance.loadAddon(fit)
          instance.open(element)
          for (const chunk of entry.chunks) instance.write(chunk)
          const output = (bytes: Uint8Array) => instance.write(bytes)
          entry.output.add(output)
          const input = instance.onData((data) => {
            if (displays.get(entry)?.inputEnabled) writeTerminal(entry, data)
          })
          display = {
            instance,
            fit,
            processId: entry.terminalId,
            inputEnabled: connectionReadyRef.current,
          }
          displays.set(entry, display)
          entry.disposeDisplay = () => {
            input.dispose()
            entry.output.delete(output)
            instance.dispose()
            displays.delete(entry)
          }
        } else {
          if (display.instance.element) element.appendChild(display.instance.element)
          if (display.processId !== entry.terminalId) {
            display.instance.reset()
            for (const chunk of entry.chunks) display.instance.write(chunk)
            display.processId = entry.terminalId
          }
        }
        const { instance, fit } = display
        display.inputEnabled = connectionReadyRef.current
        terminal.current = instance
        instance.options.disableStdin = !connectionReadyRef.current
        instance.options.theme = terminalTheme(document.documentElement)
        let resizeTimer: ReturnType<typeof setTimeout> | undefined
        const resize = () => {
          if (resizeTimer) clearTimeout(resizeTimer)
          resizeTimer = setTimeout(() => {
            if (element.clientWidth && element.clientHeight) {
              fit.fit()
              if (connectionReadyRef.current)
                void resizeTerminal(entry, instance.cols, instance.rows)
            }
          }, 60)
        }
        const observer = new ResizeObserver(resize)
        observer.observe(element)
        resize()
        cleanup = () => {
          observer.disconnect()
          if (resizeTimer) clearTimeout(resizeTimer)
          terminal.current = null
          display.inputEnabled = false
        }
        return undefined
      })
      .catch(() => {
        if (!disposed)
          setLoadError('Could not load the terminal display. Close and reopen this panel to retry.')
      })
    return () => {
      disposed = true
      cleanup()
    }
  }, [entry, entry.terminalId])
  React.useEffect(() => {
    if (terminal.current) terminal.current.options.theme = terminalTheme(document.documentElement)
  }, [theme.themeId, theme.resolvedVariant])
  React.useEffect(() => {
    const display = displays.get(entry)
    if (display) display.inputEnabled = connectionReady
    if (terminal.current) terminal.current.options.disableStdin = !connectionReady
  }, [connectionReady, entry])
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center justify-between gap-2 px-3 text-xs text-app-text-muted">
        <span role="status">
          {state.status === 'running'
            ? 'Shell running'
            : state.status === 'opening'
              ? 'Opening terminal…'
              : state.status === 'idle'
                ? 'Terminal'
                : 'Shell exited'}
        </span>
        {state.status === 'running' ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={!connectionReady}
            onClick={() => void closeTerminal(entry)}
          >
            Terminate
          </Button>
        ) : state.status !== 'opening' ? (
          <Button
            size="sm"
            variant="outline"
            disabled={!connectionReady}
            onClick={() => void openTerminal(entry)}
          >
            {state.status === 'idle' ? 'Open terminal' : 'Reopen terminal'}
          </Button>
        ) : null}
      </div>
      {state.error || loadError ? (
        <p role="alert" className="px-3 text-sm text-destructive">
          {state.error ?? loadError}
        </p>
      ) : null}
      <div ref={container} className="min-h-0 flex-1 overflow-hidden px-2 pb-2" />
    </div>
  )
}
