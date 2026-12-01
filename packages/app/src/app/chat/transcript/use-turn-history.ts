import * as React from 'react'
import type { HistoryTurnSummary } from '@codex-web/protocol/owner'
import type { ChatThreadPresentation } from '../model/types'
import type { ThreadSession } from '../session/interface'
import type { ThreadHistorySnapshot } from '../session/state/thread-history'

export function useTurnHistory(
  thread: ChatThreadPresentation,
  session: ThreadSession | undefined,
  history: ThreadHistorySnapshot | null | undefined,
  assetsRef: React.RefObject<HTMLDivElement | null>,
  scrollRef: React.RefObject<HTMLElement | null>,
  lockedRef: React.MutableRefObject<boolean>,
) {
  const [visibleIds, setVisibleIds] = React.useState(new Set<string>())
  const [bounds, setBounds] = React.useState<{ left: number; top: number; height: number } | null>(
    null,
  )
  const jumpSerial = React.useRef(0)
  const readingAnchor = React.useRef<{ element: HTMLElement; offset: number } | null>(null)
  const byId = new Map(thread.turns.map((turn) => [turn.id, turn]))
  const summaries: HistoryTurnSummary[] = history
    ? history.turns
    : thread.turns.map((turn) => ({
        id: turn.id,
        status: turn.executionStatus ?? (turn.status === 'interrupted' ? 'cancelled' : turn.status),
        hasUserInput: turn.blocks.some((block) => block.type === 'user'),
        userText: turn.blocks
          .flatMap((block) =>
            block.type === 'user'
              ? block.content.flatMap((part) => (part.type === 'text' ? part.text : []))
              : [],
          )
          .join('\n')
          .slice(0, 2000),
        assistantText:
          turn.blocks
            .flatMap((block) => (block.type === 'assistant' ? [block.text] : []))
            .at(-1)
            ?.slice(0, 2000) ?? '',
      }))
  const directory = new Map(summaries.map((turn) => [turn.id, turn]))
  for (const turn of thread.turns)
    if (!directory.has(turn.id))
      directory.set(turn.id, {
        id: turn.id,
        status: turn.executionStatus ?? 'inProgress',
        hasUserInput: turn.blocks.some((block) => block.type === 'user'),
        userText: '',
        assistantText: '',
      })
  const allTurns = [...directory.values()]
  const rounds = allTurns.filter((turn) => turn.hasUserInput)
  const identity = allTurns.map((turn) => turn.id).join('\0')
  const loadTurn = React.useCallback(
    async (id: string) => {
      await session?.loadHistoryTurn(id)
    },
    [session],
  )
  const preview = React.useCallback(
    (id: string) => {
      const summary = session?.getSnapshot().history?.turns.find((turn) => turn.id === id)
      if (summary && (!summary.userText || !summary.assistantText))
        void loadTurn(id).catch(() => {})
    },
    [loadTurn, session],
  )
  React.useEffect(() => {
    const parent = scrollRef.current
    const assets = assetsRef.current
    if (!parent || !assets) return undefined
    let frame = 0
    const elements = new Map(
      [...assets.querySelectorAll<HTMLElement>('[data-turn-id]')].map((element) => [
        element.dataset.turnId,
        element,
      ]),
    )
    const update = () => {
      frame = 0
      const viewport = parent.getBoundingClientRect()
      const nextBounds = {
        left: viewport.left,
        top: viewport.top + 56,
        height: Math.max(0, viewport.height - 56),
      }
      setBounds((previous) =>
        previous?.left === nextBounds.left &&
        previous.top === nextBounds.top &&
        previous.height === nextBounds.height
          ? previous
          : nextBounds,
      )
      const visible = new Set<string>()
      let previousRound: string | undefined
      for (const turn of allTurns) {
        if (turn.hasUserInput) previousRound = turn.id
        const element = elements.get(turn.id)
        if (!element) continue
        const rect = element.getBoundingClientRect()
        if (rect.bottom > viewport.top + 56 && rect.top < viewport.bottom && previousRound)
          visible.add(previousRound)
      }
      setVisibleIds((previous) =>
        previous.size === visible.size && [...previous].every((id) => visible.has(id))
          ? previous
          : visible,
      )
      const anchor = [...assets.querySelectorAll<HTMLElement>('[data-turn-id]')].find(
        (element) => element.getBoundingClientRect().bottom > viewport.top + 56,
      )
      readingAnchor.current =
        !lockedRef.current && anchor
          ? { element: anchor, offset: anchor.getBoundingClientRect().top }
          : null
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    parent.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    const resize = new ResizeObserver(schedule)
    resize.observe(parent)
    resize.observe(assets)
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target instanceof HTMLElement ? entry.target.dataset.turnId : undefined
          if (entry.isIntersecting && id && !session?.getSnapshot().history?.turnErrors[id])
            void loadTurn(id).catch(() => {})
        }
      },
      { root: parent, rootMargin: `${parent.clientHeight}px 0px` },
    )
    assets
      .querySelectorAll('[data-history-placeholder]')
      .forEach((element) => observer.observe(element))
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      resize.disconnect()
      parent.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [assetsRef, identity, loadTurn, scrollRef, history?.loadedTurnIds.length])
  const jump = React.useCallback(
    async (id: string) => {
      const request = ++jumpSerial.current
      await loadTurn(id)
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
      if (request !== jumpSerial.current) return
      const element = assetsRef.current?.querySelector<HTMLElement>(
        `[data-turn-id="${CSS.escape(id)}"]`,
      )
      const parent = scrollRef.current
      if (!element || !parent) throw new Error('This turn is no longer available.')
      lockedRef.current = false
      readingAnchor.current = null
      parent.scrollTop +=
        element.getBoundingClientRect().top - parent.getBoundingClientRect().top - 64
    },
    [assetsRef, loadTurn, lockedRef, scrollRef],
  )
  React.useEffect(
    () => () => {
      jumpSerial.current += 1
    },
    [thread.id],
  )
  // The previous scroll observation survives React's DOM update; restore before paint.
  React.useLayoutEffect(() => {
    const parent = scrollRef.current
    const anchor = readingAnchor.current
    if (!parent || lockedRef.current || !anchor?.element.isConnected) return
    parent.scrollTop += anchor.element.getBoundingClientRect().top - anchor.offset
  }, [assetsRef, identity, history?.loadedTurnIds.length, lockedRef, scrollRef])
  return { allTurns, rounds, byId, visibleIds, bounds, jump, preview, loadTurn }
}
