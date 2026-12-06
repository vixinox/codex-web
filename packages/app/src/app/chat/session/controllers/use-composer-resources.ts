import * as React from 'react'
import type { ComposerRuntimeAdapter } from '../adapters/composer-adapter'
import type { SkillPickerViewModel } from '@/app/chat/model/composer-types'
import { presentAppError } from '@/lib/errors/presentation'
import { isCodexUnavailable } from './composer-errors'

/** Owns cancellable Composer reads and their runtime-scoped subscriptions. */
export function useComposerResources(
  adapter: ComposerRuntimeAdapter,
  targetProjectId: string | null,
  runtimeReady: boolean,
  runtimeStatus: string | undefined,
  onUnavailable?: () => void,
) {
  const onUnavailableRef = React.useRef(onUnavailable)
  onUnavailableRef.current = onUnavailable
  const [skills, setSkills] = React.useState<SkillPickerViewModel>({
    status: 'loading',
    items: [],
  })
  const [skillRetryKey, setSkillRetryKey] = React.useState(0)
  const [settledSkillRequest, setSettledSkillRequest] = React.useState<string | null>(null)
  const [contextWindow, setContextWindow] = React.useState<number | undefined>(undefined)
  React.useEffect(() => {
    if (!runtimeReady) return undefined
    const controller = new AbortController()
    const requestKey = `${targetProjectId ?? '<root>'}\0${skillRetryKey}`
    void adapter
      .listSkills(targetProjectId, controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return undefined
        setSkills({ status: 'ready', items })
        setSettledSkillRequest(requestKey)
        return undefined
      })
      .catch((nextError: unknown) => {
        if (
          controller.signal.aborted ||
          (nextError instanceof DOMException && nextError.name === 'AbortError')
        )
          return
        if (isCodexUnavailable(nextError)) onUnavailableRef.current?.()
        setSkills({
          status: 'error',
          items: [],
          message:
            adapter.messages?.skillsError ??
            presentAppError(nextError, 'Could not load skills right now.'),
        })
        setSettledSkillRequest(requestKey)
      })
    return () => controller.abort()
  }, [adapter, runtimeReady, skillRetryKey, targetProjectId])

  React.useEffect(
    () =>
      runtimeReady
        ? adapter.subscribeToSkillChanges?.(() => setSkillRetryKey((value) => value + 1))
        : undefined,
    [adapter, runtimeReady],
  )

  const readContextWindow = adapter.readContextWindow
  React.useEffect(() => {
    if (!runtimeReady || !readContextWindow) return undefined
    const controller = new AbortController()
    void readContextWindow(controller.signal)
      .then((window) => {
        if (!controller.signal.aborted) setContextWindow(window)
        return undefined
      })
      .catch((nextError: unknown) => {
        if (
          controller.signal.aborted ||
          (nextError instanceof DOMException && nextError.name === 'AbortError')
        )
          return
        if (isCodexUnavailable(nextError)) onUnavailableRef.current?.()
        setContextWindow(undefined)
      })
    return () => controller.abort()
  }, [readContextWindow, runtimeReady, runtimeStatus])

  const skillRequestKey = `${targetProjectId ?? '<root>'}\0${skillRetryKey}`
  const viewSkills: SkillPickerViewModel = !runtimeReady
    ? { status: 'ready', items: [] }
    : settledSkillRequest === skillRequestKey
      ? skills
      : { status: 'loading', items: skills.items }
  return {
    skills: viewSkills,
    contextWindow,
    retrySkills: () => setSkillRetryKey((value) => value + 1),
  }
}
