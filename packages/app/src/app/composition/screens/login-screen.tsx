import * as React from 'react'
import { useLocation, useNavigate } from 'react-router'
import { ArrowRight, Ellipsis, KeyRound, Loader2, LogOut, Trash2, Wifi } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/shared/copy-button'
import { GridBackground } from '@/components/shared/grid-background'
import { StepTimeline, StepTimelineItem } from '@/components/shared/step-timeline'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { createOwnerRuntime } from '@/lib/owner-ws/owner-runtime'
import { redeemEnrollmentOnce } from '@/lib/remote/admission'
import {
  clearConnectionProfileSession,
  listConnectionProfiles,
  loadConnectionProfile,
  loadConnectionProfileSession,
  isPairedClientTokenExpired,
  removeConnectionProfile,
  type ConnectionProfileSummary,
} from '@/lib/remote/device-key-store'
import { createRelayOwnerSocket } from '@/lib/remote/relay-owner-socket'
import { parseEnrollmentUrl } from '@codex-web/protocol/relay/crypto'
import { ownerTargetKind } from '@/lib/owner-ws/target'
import {
  canResumeConnection,
  presentSignInError,
  signInCopy,
  type SignInFeedback,
} from './sign-in-presentation'
import { connectSavedProfile, type SignInMode } from './sign-in-connection'
import { SignInLinkActions } from './sign-in-link-actions'

export function LoginScreen() {
  const navigate = useNavigate()
  const location = useLocation()
  const isLocal = ownerTargetKind(window.location.origin) === 'local'
  const locale = navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
  const copy = React.useMemo(() => signInCopy(locale), [locale])
  const [profiles, setProfiles] = React.useState<ConnectionProfileSummary[]>([])
  const [listState, setListState] = React.useState<'loading' | 'ready' | 'error'>('loading')
  const [listAttempt, setListAttempt] = React.useState(0)
  const [busy, setBusy] = React.useState<string | null>(null)
  const operationInFlight = React.useRef(false)
  const [error, setError] = React.useState<SignInFeedback | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)
  const [statuses, setStatuses] = React.useState<Record<string, SignInFeedback | undefined>>({})
  const [needsVerification, setNeedsVerification] = React.useState<Record<string, boolean>>({})
  const hasLoginLink = location.pathname === '/app/enroll'
  const [loginAttempt, setLoginAttempt] = React.useState(0)

  const refreshProfiles = React.useCallback(async () => {
    setProfiles(await listConnectionProfiles())
  }, [])

  React.useEffect(() => {
    if (isLocal || hasLoginLink) return undefined
    let active = true
    setListState('loading')
    setError(null)
    void listConnectionProfiles()
      .then((saved) => {
        if (!active) return undefined
        setProfiles(saved)
        setListState('ready')
        return undefined
      })
      .catch((cause) => {
        if (!active) return undefined
        setError(presentSignInError(cause, copy.readError, locale))
        setListState('error')
        return undefined
      })
    return () => {
      active = false
    }
  }, [isLocal, hasLoginLink, listAttempt, copy, locale])

  React.useEffect(() => {
    if (isLocal || !hasLoginLink) {
      setBusy(null)
      return undefined
    }
    let active = true
    const parsedLink = parseEnrollmentUrl(
      `${window.location.origin}${location.pathname}${location.search}${location.hash}`,
      window.location.origin,
    )
    setError(null)
    if (!parsedLink) {
      setError({ message: copy.invalidLink, error: true, retryable: false })
      setBusy(null)
      return undefined
    }
    setBusy('link')
    void redeemEnrollmentOnce(parsedLink.reference, parsedLink.nodeId, parsedLink.next)
      .then(async (result) => {
        if (!active) return undefined
        sessionStorage.setItem('codex-web:active-connection-profile', result.profileId)
        const target =
          result.next === 'connection'
            ? '/app/settings/connection'
            : `/app?connection=${encodeURIComponent(result.profileId)}`
        await navigate(target, {
          replace: true,
          state: { connectionProfileId: result.profileId },
        })
        return undefined
      })
      .catch((cause) => {
        if (active) setError(presentSignInError(cause, copy.linkError, locale))
      })
      .finally(() => {
        if (active) setBusy(null)
      })
    return () => {
      active = false
    }
  }, [
    isLocal,
    hasLoginLink,
    location.pathname,
    location.search,
    location.hash,
    loginAttempt,
    navigate,
    copy,
    locale,
  ])

  const connectProfile = async (id: string, mode: SignInMode) => {
    const result = await connectSavedProfile(id, mode, locale, () => {
      setStatuses((current) => ({ ...current, [id]: { message: copy.verifying } }))
    })
    if (result.kind === 'verification-required') {
      setNeedsVerification((current) => ({ ...current, [id]: true }))
      setStatuses((current) => ({ ...current, [id]: { message: copy.verificationRequired } }))
      return
    }
    if (result.kind === 'tested') {
      setStatuses((current) => ({
        ...current,
        [id]: { message: result.authenticated ? copy.testPassed : copy.reachable },
      }))
      return
    }
    sessionStorage.setItem('codex-web:active-connection-profile', id)
    await navigate(`/app?connection=${encodeURIComponent(id)}`, {
      replace: true,
      state: { remoteOwnerId: result.ownerId, connectionProfileId: id },
    })
  }

  const run = async (key: string, id: string, action: () => Promise<void>) => {
    if (operationInFlight.current) return
    operationInFlight.current = true
    setBusy(key)
    setNotice(null)
    setStatuses((current) => ({
      ...current,
      [id]: key.startsWith('test:') ? { message: copy.testing } : undefined,
    }))
    try {
      await action()
    } catch (cause) {
      setStatuses((current) => ({
        ...current,
        [id]: presentSignInError(cause, copy.connectionError, locale),
      }))
    } finally {
      operationInFlight.current = false
      setBusy(null)
    }
  }

  const removeProfile = async (id: string) => {
    const profile = await loadConnectionProfile(id)
    if (profile?.deviceId && profile.pairedClientToken && profile.trustEpoch !== null) {
      const session = await loadConnectionProfileSession(id)
      if (session) {
        const target = {
          nodeId: profile.nodeId,
          trustEpoch: profile.trustEpoch,
          clientToken: profile.pairedClientToken,
          deviceId: profile.deviceId,
          publicKey: profile.publicKey,
          privateKey: profile.privateKey,
          expectedOwnerPublicKey: profile.ownerPublicKey,
          expectedSigningPublicKey: profile.signingPublicKey,
          reauth: isPairedClientTokenExpired(profile.pairedClientToken),
        }
        const runtime = createOwnerRuntime(() => createRelayOwnerSocket(profile.relayUrl, target))
        try {
          await runtime.connect({
            url: profile.relayUrl,
            sessionToken: session.token,
            clientId: 'owner-connection-removal',
            capabilities: ['owner'],
          })
          await runtime.request('remote.devices.revoke', { deviceId: profile.deviceId })
        } catch {
          // Local secrets are removed even when Owner cannot be reached.
        } finally {
          runtime.close('connection removed')
        }
      }
    }
    await removeConnectionProfile(id)
    if (sessionStorage.getItem('codex-web:active-connection-profile') === id)
      sessionStorage.removeItem('codex-web:active-connection-profile')
    await refreshProfiles()
    setNotice(copy.removed)
  }

  return (
    <div className="relative isolate min-h-svh overflow-x-clip bg-background text-foreground motion-reduce:[&_button]:transition-none">
      <GridBackground />
      <main className="mx-auto flex min-h-svh w-full max-w-7xl flex-col gap-14 px-5 py-10 sm:gap-16 sm:px-8 sm:py-14 lg:px-12 lg:py-16">
        <header className="mt-8 flex max-w-3xl flex-col gap-5 sm:mt-10 md:ml-8 lg:mt-12">
          <h1 className="text-3xl font-medium tracking-tight sm:text-4xl lg:text-5xl">Codex Web</h1>
          <p className="max-w-2xl text-lg leading-7 text-muted-foreground sm:text-xl sm:leading-8">
            {copy.title}
          </p>
        </header>
        <div className="flex w-full max-w-[720px] flex-col gap-10 md:ml-8">
          {hasLoginLink ? (
            <section
              aria-labelledby="link-heading"
              aria-busy={busy === 'link'}
              className="flex flex-col gap-5"
            >
              <h2
                id="link-heading"
                className="flex items-center gap-3 text-2xl font-medium tracking-tight"
              >
                {!error ? (
                  <Loader2
                    className="size-5 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                ) : null}
                {error ? copy.linkFailed : copy.signingIn}
              </h2>
              {busy === 'link' || !error ? (
                <p role="status" className="leading-relaxed text-muted-foreground">
                  {copy.signingInDescription}
                </p>
              ) : (
                <>
                  <Alert variant="destructive">
                    <AlertDescription className="whitespace-pre-line break-words">
                      {error.message}
                    </AlertDescription>
                  </Alert>
                  <div className="flex flex-col gap-3 sm:flex-row">
                    {error.retryable !== false ? (
                      <Button
                        size="lg"
                        className="min-h-11"
                        onClick={() => setLoginAttempt((attempt) => attempt + 1)}
                      >
                        {copy.retry}
                      </Button>
                    ) : null}
                    <Button
                      size="lg"
                      className="min-h-11"
                      variant="outline"
                      onClick={() => void navigate('/login', { replace: true })}
                    >
                      {copy.back}
                    </Button>
                  </div>
                </>
              )}
            </section>
          ) : listState === 'loading' ? (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2
                className="size-4 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              {copy.loading}
            </p>
          ) : listState === 'error' ? (
            <div className="flex flex-col items-start gap-4">
              <Alert variant="destructive">
                <AlertDescription className="whitespace-pre-line break-words">
                  {error?.message ?? copy.readError}
                </AlertDescription>
              </Alert>
              <Button className="min-h-11" onClick={() => setListAttempt((attempt) => attempt + 1)}>
                {copy.retry}
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              </Button>
            </div>
          ) : (
            <>
              {notice ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {notice}
                </p>
              ) : null}
              {profiles.length > 0 ? (
                <section
                  aria-labelledby="saved-connections-heading"
                  className="flex flex-col gap-5"
                >
                  <div className="flex flex-col gap-2">
                    <h2
                      id="saved-connections-heading"
                      className="text-2xl font-medium tracking-tight"
                    >
                      {copy.savedConnections}
                    </h2>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {copy.description}
                    </p>
                  </div>
                  {profiles.map((profile) => {
                    const name = profile.label.trim() || copy.defaultName
                    const status = statuses[profile.id]
                    const resumable = canResumeConnection(profile) && !needsVerification[profile.id]
                    const verifying = busy === `passkey:${profile.id}`
                    return (
                      <Card key={profile.id}>
                        <CardHeader className="min-w-0">
                          <CardTitle
                            className="min-w-0 [overflow-wrap:anywhere]"
                            role="heading"
                            aria-level={3}
                          >
                            {name}
                          </CardTitle>
                          <CardDescription>
                            {profile.lastConnectedAt
                              ? `${copy.lastConnected}${new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(profile.lastConnectedAt))}`
                              : copy.neverConnected}
                          </CardDescription>
                          <CardAction>
                            <DropdownMenu>
                              <DropdownMenuTrigger
                                render={
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-lg"
                                    className="size-11"
                                    aria-label={copy.more(name)}
                                    disabled={busy !== null}
                                  />
                                }
                              >
                                <Ellipsis aria-hidden="true" />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent
                                align="end"
                                className="w-64 max-w-[calc(100vw-2rem)] motion-reduce:animate-none"
                              >
                                <DropdownMenuGroup>
                                  <DropdownMenuItem
                                    className="min-h-11"
                                    disabled={busy !== null}
                                    onClick={() =>
                                      void run(`test:${profile.id}`, profile.id, () =>
                                        connectProfile(profile.id, 'test'),
                                      )
                                    }
                                  >
                                    <Wifi aria-hidden="true" />
                                    {copy.test}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    className="min-h-11"
                                    disabled={busy !== null || !profile.hasSession}
                                    onClick={() =>
                                      void run(`logout:${profile.id}`, profile.id, async () => {
                                        await clearConnectionProfileSession(profile.id)
                                        if (
                                          sessionStorage.getItem(
                                            'codex-web:active-connection-profile',
                                          ) === profile.id
                                        )
                                          sessionStorage.removeItem(
                                            'codex-web:active-connection-profile',
                                          )
                                        await refreshProfiles()
                                        setStatuses((current) => ({
                                          ...current,
                                          [profile.id]: { message: copy.loggedOut },
                                        }))
                                      })
                                    }
                                  >
                                    <LogOut aria-hidden="true" />
                                    {copy.logout}
                                  </DropdownMenuItem>
                                </DropdownMenuGroup>
                                <DropdownMenuSeparator />
                                <DropdownMenuGroup>
                                  <DropdownMenuItem
                                    className="min-h-11"
                                    variant="destructive"
                                    disabled={busy !== null}
                                    onClick={() =>
                                      void run(`remove:${profile.id}`, profile.id, () =>
                                        removeProfile(profile.id),
                                      )
                                    }
                                  >
                                    <Trash2 aria-hidden="true" />
                                    {copy.remove}
                                  </DropdownMenuItem>
                                </DropdownMenuGroup>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </CardAction>
                        </CardHeader>
                        <CardContent className="flex flex-col gap-4">
                          {profile.paired ? (
                            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                              {resumable ? (
                                <Button
                                  size="lg"
                                  className="min-h-11"
                                  disabled={busy !== null}
                                  onClick={() =>
                                    void run(`resume:${profile.id}`, profile.id, () =>
                                      connectProfile(profile.id, 'resume'),
                                    )
                                  }
                                >
                                  {busy === `resume:${profile.id}` ? (
                                    <Loader2
                                      data-icon="inline-start"
                                      className="animate-spin motion-reduce:animate-none"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <ArrowRight data-icon="inline-start" aria-hidden="true" />
                                  )}
                                  {busy === `resume:${profile.id}` ? copy.connecting : copy.connect}
                                </Button>
                              ) : null}
                              <Button
                                size="lg"
                                variant={resumable ? 'outline' : 'default'}
                                className="min-h-11"
                                disabled={busy !== null}
                                onClick={() =>
                                  void run(`passkey:${profile.id}`, profile.id, () =>
                                    connectProfile(profile.id, 'passkey'),
                                  )
                                }
                              >
                                {verifying ? (
                                  <Loader2
                                    data-icon="inline-start"
                                    className="animate-spin motion-reduce:animate-none"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <KeyRound data-icon="inline-start" aria-hidden="true" />
                                )}
                                {verifying ? copy.connecting : copy.passkey}
                              </Button>
                            </div>
                          ) : (
                            <p className="text-sm leading-relaxed text-muted-foreground">
                              {copy.needsLink}
                            </p>
                          )}
                          {status ? (
                            status.error ? (
                              <Alert variant="destructive">
                                <AlertDescription className="whitespace-pre-line break-words">
                                  {status.message}
                                </AlertDescription>
                              </Alert>
                            ) : (
                              <p
                                role="status"
                                className="whitespace-pre-line break-words text-sm text-muted-foreground"
                              >
                                {status.message}
                              </p>
                            )
                          ) : profile.paired && !resumable ? (
                            <p className="text-sm leading-relaxed text-muted-foreground">
                              {copy.passkeyHint}
                            </p>
                          ) : null}
                        </CardContent>
                      </Card>
                    )
                  })}
                  <p className="text-sm leading-relaxed text-muted-foreground">{copy.storage}</p>
                </section>
              ) : null}
              {profiles.length > 0 ? <Separator /> : null}
              <SignInGuide copy={copy} />
            </>
          )}
        </div>
      </main>
    </div>
  )
}

function SignInGuide({ copy }: { copy: ReturnType<typeof signInCopy> }) {
  return (
    <section aria-label={copy.firstConnection} className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h2 className="text-2xl font-medium tracking-tight">{copy.firstConnection}</h2>
        <p className="leading-relaxed text-muted-foreground">{copy.firstConnectionHint}</p>
      </div>
      <StepTimeline>
        {[
          { title: copy.getLink, description: copy.stepOne },
          { title: copy.openLink, description: copy.stepTwo },
        ].map((step, index) => (
          <StepTimelineItem
            key={step.title}
            step={index + 1}
            title={step.title}
            description={step.description}
          >
            {index === 1 ? <SignInLinkActions copy={copy} /> : null}
          </StepTimelineItem>
        ))}
      </StepTimeline>
      <div className="flex flex-col items-start gap-4">
        <div className="flex w-full flex-col gap-3">
          <h3 className="font-medium">{copy.help}</h3>
          <p className="text-sm leading-relaxed text-muted-foreground">{copy.helpDetails}</p>
          <div className="flex min-w-0 items-center gap-3 rounded-xl border bg-card px-3 py-2.5 sm:px-4">
            <pre className="min-w-0 flex-1 overflow-x-auto text-sm leading-7">
              <code>pnpm manage enrollment issue</code>
            </pre>
            <CopyButton
              text="pnpm manage enrollment issue"
              aria-label={copy.copyCommand}
              copiedLabel={copy.commandCopied}
              variant="ghost"
            />
          </div>
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground">{copy.linkHint}</p>
      </div>
    </section>
  )
}
