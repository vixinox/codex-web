import * as React from 'react'
import { ImagePlus, Link, Loader2, ScanQrCode } from 'lucide-react'
import { useNavigate } from 'react-router'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { signInCopy } from './sign-in-presentation'
import {
  acquireSignInCamera,
  readSignInImage,
  signInLinkTarget,
  startSignInCamera,
} from './sign-in-link-input'

type InputMode = 'camera' | 'scan' | 'image' | 'link'

export function SignInLinkActions({ copy }: { copy: ReturnType<typeof signInCopy> }) {
  const navigate = useNavigate()
  const [mode, setMode] = React.useState<InputMode | null>(null)
  const [value, setValue] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const [cameraReady, setCameraReady] = React.useState(false)
  const [preview, setPreview] = React.useState<HTMLVideoElement | null>(null)
  const stopCamera = React.useRef<(() => void) | null>(null)
  const fileInput = React.useRef<HTMLInputElement>(null)
  const imageWork = React.useRef<AbortController | null>(null)
  const navigating = React.useRef(false)

  const changeMode = React.useCallback((next: InputMode | null) => {
    stopCamera.current?.()
    imageWork.current?.abort()
    imageWork.current = null
    setError(null)
    setCameraReady(false)
    setValue('')
    setMode(next)
  }, [])

  const acceptLink = React.useCallback(
    (input: string) => {
      if (navigating.current) return
      const target = signInLinkTarget(input, window.location.origin)
      if (!target) {
        setError(copy.inputInvalid)
        return
      }
      navigating.current = true
      changeMode(null)
      void Promise.resolve(navigate(target)).catch(() => {
        navigating.current = false
        setMode('link')
        setError(copy.linkError)
      })
    },
    [changeMode, copy, navigate],
  )

  React.useEffect(() => {
    const pause = () => {
      if (document.visibilityState !== 'hidden') return
      stopCamera.current?.()
      imageWork.current?.abort()
      setMode((current) => (current === 'camera' || current === 'image' ? 'scan' : current))
    }
    document.addEventListener('visibilitychange', pause)
    return () => {
      document.removeEventListener('visibilitychange', pause)
      imageWork.current?.abort()
    }
  }, [])

  React.useEffect(() => {
    if (mode !== 'camera' || !preview) return undefined
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setMode('scan')
      setError(copy.cameraUnavailable)
      return undefined
    }
    const camera = startSignInCamera({
      acquire: (signal) => acquireSignInCamera(preview, signal),
      onReady: () => setCameraReady(true),
      onValue: (text) => {
        setMode('scan')
        acceptLink(text)
      },
      onError: (cause) => {
        setMode('scan')
        setError(
          cause instanceof DOMException && cause.name === 'NotAllowedError'
            ? copy.cameraDenied
            : copy.cameraUnavailable,
        )
      },
    })
    stopCamera.current = camera.stop
    return () => {
      camera.stop()
      if (stopCamera.current === camera.stop) stopCamera.current = null
    }
  }, [mode, preview, acceptLink, copy])

  const chooseImage = async (file: File) => {
    changeMode('image')
    const work = new AbortController()
    imageWork.current = work
    try {
      const text = await readSignInImage(file, work.signal)
      if (work.signal.aborted) return
      setMode('scan')
      acceptLink(text)
    } catch {
      if (work.signal.aborted) return
      setMode('scan')
      setError(copy.imageFailed)
    } finally {
      if (imageWork.current === work) imageWork.current = null
    }
  }

  return (
    <Dialog
      open={mode !== null}
      onOpenChange={(open) => {
        if (!open) changeMode(null)
      }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <DialogTrigger
          render={<Button className="min-h-11 rounded-full" onClick={() => changeMode('camera')} />}
        >
          <ScanQrCode data-icon="inline-start" aria-hidden="true" />
          {copy.scanCode}
        </DialogTrigger>
        <DialogTrigger
          render={
            <Button
              variant="outline"
              className="min-h-11 rounded-full"
              onClick={() => changeMode('link')}
            />
          }
        >
          <Link data-icon="inline-start" aria-hidden="true" />
          {copy.enterLink}
        </DialogTrigger>
      </div>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto motion-reduce:animate-none sm:max-w-md">
        <DialogHeader className="pr-7">
          <DialogTitle>{mode === 'link' ? copy.enterLink : copy.scanCode}</DialogTitle>
          <DialogDescription>
            {mode === 'link' ? copy.enterLinkHint : copy.scanHint}
          </DialogDescription>
        </DialogHeader>
        {mode === 'link' ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              acceptLink(value)
            }}
          >
            <FieldGroup>
              <Field data-invalid={Boolean(error)}>
                <FieldLabel htmlFor="sign-in-link">{copy.linkLabel}</FieldLabel>
                <Input
                  id="sign-in-link"
                  className="min-h-11"
                  value={value}
                  onChange={(event) => {
                    setValue(event.target.value)
                    setError(null)
                  }}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  inputMode="url"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'sign-in-input-error' : undefined}
                />
              </Field>
            </FieldGroup>
            {error ? <InputError message={error} /> : null}
            <Button type="submit" className="min-h-11 rounded-full" disabled={!value.trim()}>
              {copy.continueLink}
            </Button>
          </form>
        ) : (
          <>
            <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg border bg-muted">
              {mode === 'camera' ? (
                <video
                  ref={setPreview}
                  muted
                  autoPlay
                  playsInline
                  aria-label={copy.cameraPreview}
                  className="absolute inset-0 size-full object-cover"
                />
              ) : null}
              {mode !== 'camera' || !cameraReady ? (
                <p
                  role="status"
                  className="relative flex items-center gap-2 px-4 text-center text-sm text-muted-foreground"
                >
                  {mode === 'camera' || mode === 'image' ? (
                    <Loader2
                      className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  ) : null}
                  {mode === 'camera'
                    ? copy.cameraStarting
                    : mode === 'image'
                      ? copy.imageReading
                      : copy.scanPaused}
                </p>
              ) : null}
            </div>
            {error ? <InputError message={error} /> : null}
            {mode === 'scan' ? (
              <Button className="min-h-11 rounded-full" onClick={() => changeMode('camera')}>
                {copy.startCamera}
              </Button>
            ) : null}
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              className="hidden"
              tabIndex={-1}
              aria-label={copy.chooseImage}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void chooseImage(file)
              }}
            />
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Button
                variant="outline"
                className="min-h-11 rounded-full"
                disabled={mode === 'image'}
                onClick={() => {
                  changeMode('scan')
                  fileInput.current?.click()
                }}
              >
                <ImagePlus data-icon="inline-start" aria-hidden="true" />
                {copy.chooseImage}
              </Button>
              <Button
                variant="ghost"
                className="min-h-11 rounded-full"
                onClick={() => changeMode('link')}
              >
                <Link data-icon="inline-start" aria-hidden="true" />
                {copy.enterLink}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function InputError({ message }: { message: string }) {
  return (
    <Alert variant="destructive" id="sign-in-input-error">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}
