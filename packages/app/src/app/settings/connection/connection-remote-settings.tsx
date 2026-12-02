import { useEffect, useId, useRef, useState } from 'react'
import { DEFAULT_REMOTE_DEPLOYMENT } from '@codex-web/protocol/deployment'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { SettingsSection } from '@/app/settings/settings-page-layout'
import { presentAppError } from '@/lib/errors/presentation'
import { remoteDeploymentMismatch } from './connection-model'
import type {
  ConnectionClient,
  RemoteConfiguration,
  RemoteConfigurationState,
  RemoteAddressTarget,
  RemoteAddressHealth,
} from './connection-model'

type AddressCheck = { url: string; checking: boolean; result?: RemoteAddressHealth }
type Checks = Partial<Record<RemoteAddressTarget, AddressCheck>>

export function RemoteAccessSettings({
  client,
  local,
}: {
  client: ConnectionClient
  local: boolean
}) {
  const id = useId()
  const [configuration, setConfiguration] = useState<RemoteConfigurationState | null>(null)
  const [draft, setDraft] = useState<RemoteConfiguration>({ ...DEFAULT_REMOTE_DEPLOYMENT })
  const [editing, setEditing] = useState(false)
  const [checks, setChecks] = useState<Checks>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmation, setConfirmation] = useState<'save' | 'disable' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const pending = useRef(false)
  const generation = useRef(0)
  const checksGeneration = useRef({ app: 0, relay: 0 })
  const draftRef = useRef(draft)

  const setAddresses = (value: RemoteConfiguration) => {
    draftRef.current = value
    checksGeneration.current.app += 1
    checksGeneration.current.relay += 1
    setDraft(value)
    setChecks({})
  }
  const checkAddress = async (target: RemoteAddressTarget, url: string) => {
    if (!local) return
    const request = ++checksGeneration.current[target]
    const current = generation.current
    setChecks((previous) => ({ ...previous, [target]: { url, checking: true } }))
    let result: RemoteAddressHealth
    try {
      result = await client.testRemoteAddress(target, url)
    } catch (cause) {
      result = {
        target,
        url,
        status: 'unavailable',
        message: presentAppError(cause, 'Unable to test this address'),
      }
    }
    if (generation.current !== current || checksGeneration.current[target] !== request) return
    const value = target === 'app' ? draftRef.current.appOrigin : draftRef.current.relayUrl
    if (value.trim() !== url) return
    setChecks((previous) => ({ ...previous, [target]: { url, checking: false, result } }))
  }

  useEffect(() => {
    const current = ++generation.current
    setError(null)
    setConfiguration(null)
    setEditing(false)
    void client
      .getRemoteConfiguration()
      .then((value) => {
        if (generation.current !== current) return undefined
        setConfiguration(value)
        const addresses = (local ? value.saved : value.active) ?? { ...DEFAULT_REMOTE_DEPLOYMENT }
        setAddresses(addresses)
        if (local) {
          void checkAddress('app', addresses.appOrigin)
          void checkAddress('relay', addresses.relayUrl)
        }
        return undefined
      })
      .catch((cause: unknown) => {
        if (generation.current === current)
          setError(presentAppError(cause, 'Unable to load remote access settings'))
      })
    return () => {
      generation.current += 1
    }
  }, [client, local, attempt])

  const save = async (value: RemoteConfiguration | null) => {
    if (!local || pending.current) return
    const current = generation.current
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      const result = await client.saveRemoteConfiguration(value)
      if (generation.current !== current) return
      setConfiguration(result)
      setEditing(false)
      setAddresses(result.saved ?? { ...DEFAULT_REMOTE_DEPLOYMENT })
    } catch (cause) {
      if (generation.current === current)
        setError(presentAppError(cause, 'Unable to save remote access settings'))
    } finally {
      pending.current = false
      if (generation.current === current) setBusy(false)
    }
  }
  const changeAddress = (target: RemoteAddressTarget, value: string) => {
    checksGeneration.current[target] += 1
    const next = { ...draftRef.current, [target === 'app' ? 'appOrigin' : 'relayUrl']: value }
    draftRef.current = next
    setDraft(next)
    setChecks((previous) => ({ ...previous, [target]: undefined }))
  }
  const changed =
    !configuration?.saved ||
    draft.appOrigin.trim() !== configuration.saved.appOrigin ||
    draft.relayUrl.trim() !== configuration.saved.relayUrl
  const mismatch = remoteDeploymentMismatch(checks.app?.result, draft.relayUrl)
  const unavailable =
    mismatch || Object.values(checks).some((check) => check?.result?.status === 'unavailable')

  return (
    <SettingsSection
      title="Remote access"
      description={
        local
          ? 'Uses the built-in App and Relay by default. Edit only to use your own deployment.'
          : 'Remote access is managed on the computer running Codex Web.'
      }
    >
      <div className="flex flex-col gap-5">
        {error ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
            {!configuration ? (
              <Button variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
                Retry
              </Button>
            ) : null}
          </div>
        ) : null}
        {!configuration && !error ? (
          <p className="text-sm text-muted-foreground" role="status">
            Loading remote access settings...
          </p>
        ) : null}
        {configuration ? (
          <>
            {configuration.restartRequired ? (
              <p className="text-sm text-muted-foreground" role="status">
                Saved. Restart the Owner to apply these changes. Current connections keep using the
                active addresses.
              </p>
            ) : null}
            {!configuration.saved && local ? (
              <p className="text-sm text-muted-foreground">
                Remote access is disabled in the saved settings. Edit and save to enable it.
              </p>
            ) : null}
            {local || configuration.active ? (
              <form
                className="flex flex-col gap-5"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (editing) setConfirmation('save')
                }}
              >
                <AddressField
                  id={`${id}-app`}
                  label="App address"
                  value={draft.appOrigin}
                  editing={local && editing}
                  disabled={busy}
                  local={local}
                  check={checks.app}
                  mismatch={mismatch}
                  onChange={(value) => changeAddress('app', value)}
                  onTest={() => void checkAddress('app', draft.appOrigin.trim())}
                />
                <AddressField
                  id={`${id}-relay`}
                  label="Relay address"
                  value={draft.relayUrl}
                  editing={local && editing}
                  disabled={busy}
                  local={local}
                  check={checks.relay}
                  onChange={(value) => changeAddress('relay', value)}
                  onTest={() => void checkAddress('relay', draft.relayUrl.trim())}
                />
                {local ? (
                  <div className="flex flex-wrap gap-3">
                    {editing ? (
                      <>
                        <Button
                          type="submit"
                          disabled={
                            busy || !changed || !draft.appOrigin.trim() || !draft.relayUrl.trim()
                          }
                        >
                          Save changes
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy}
                          onClick={() => {
                            setEditing(false)
                            setAddresses(configuration.saved ?? { ...DEFAULT_REMOTE_DEPLOYMENT })
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => setAddresses({ ...DEFAULT_REMOTE_DEPLOYMENT })}
                        >
                          Use default addresses
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => setEditing(true)}
                      >
                        Edit addresses
                      </Button>
                    )}
                    {configuration.saved ? (
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setConfirmation('disable')}
                      >
                        Disable remote access
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </form>
            ) : (
              <p className="text-sm text-muted-foreground">Remote access is not active.</p>
            )}
            {local && configuration.restartRequired ? (
              <div className="flex flex-col gap-1 text-xs text-muted-foreground">
                <p className="break-all">
                  Active App: {configuration.active?.appOrigin ?? 'Disabled'}
                </p>
                {configuration.active ? (
                  <p className="break-all">Active Relay: {configuration.active.relayUrl}</p>
                ) : null}
              </div>
            ) : null}
            {busy ? (
              <p role="status" className="text-sm text-muted-foreground">
                Saving...
              </p>
            ) : null}
          </>
        ) : null}
      </div>
      <AlertDialog
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmation === 'disable' ? 'Disable remote access?' : 'Save remote addresses?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmation === 'disable'
                ? 'Remote browsers cannot connect after the Owner restarts. Local access and registered devices are preserved.'
                : 'Changes take effect after restarting the Owner. Changing the App domain requires setting up Passkey again.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirmation === 'save' ? (
            <div className="space-y-3 text-sm">
              <p className="break-all">App: {draft.appOrigin.trim()}</p>
              <p className="break-all">Relay: {draft.relayUrl.trim()}</p>
              {unavailable ? (
                <p className="text-destructive" role="alert">
                  A service is unavailable or the addresses do not match. Save only if these are the
                  intended deployment addresses.
                </p>
              ) : (
                <p className="text-muted-foreground">
                  Service checks do not guarantee availability. Save only addresses you trust.
                </p>
              )}
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const value = confirmation
                setConfirmation(null)
                void save(
                  value === 'disable'
                    ? null
                    : { appOrigin: draft.appOrigin.trim(), relayUrl: draft.relayUrl.trim() },
                )
              }}
            >
              {confirmation === 'disable' ? 'Disable remote access' : 'Confirm and save'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  )
}

function AddressField({
  id,
  label,
  value,
  editing,
  disabled,
  local,
  check,
  mismatch,
  onChange,
  onTest,
}: {
  id: string
  label: string
  value: string
  editing: boolean
  disabled: boolean
  local: boolean
  check?: AddressCheck
  mismatch?: boolean
  onChange: (value: string) => void
  onTest: () => void
}) {
  const failed = check?.result?.status === 'unavailable' || mismatch
  const message = mismatch
    ? 'This App uses a different Relay. Use the matching deployment addresses.'
    : check?.checking
      ? 'Checking from the Owner computer...'
      : check?.result?.message
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="url"
          value={value}
          required
          readOnly={!editing}
          disabled={disabled}
          autoComplete="off"
          aria-invalid={failed || undefined}
          aria-describedby={`${id}-status`}
          onChange={(event) => onChange(event.target.value)}
        />
        {local ? (
          <Button
            type="button"
            variant="outline"
            disabled={disabled || check?.checking || !value.trim()}
            onClick={onTest}
            aria-label={`Test ${label.toLowerCase()}`}
          >
            {check?.checking ? 'Testing...' : 'Test'}
          </Button>
        ) : null}
      </div>
      {message ? (
        <p
          id={`${id}-status`}
          role="status"
          className={`text-xs ${failed ? 'text-destructive' : 'text-muted-foreground'}`}
        >
          {message}
        </p>
      ) : (
        <p id={`${id}-status`} className="text-xs text-muted-foreground">
          {id.endsWith('-app')
            ? 'HTTPS website origin. Passkeys are bound to this domain.'
            : 'WSS endpoint used by the remote website.'}
        </p>
      )}
    </div>
  )
}
