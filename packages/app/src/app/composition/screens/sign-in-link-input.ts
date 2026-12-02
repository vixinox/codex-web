import { parseEnrollmentUrl } from '@codex-web/protocol/relay/crypto'

export function signInLinkTarget(value: string, origin: string): string | null {
  const link = value.trim()
  if (!parseEnrollmentUrl(link, origin)) return null
  const url = new URL(link)
  if (url.username || url.password) return null
  return `${url.pathname}${url.hash}`
}

export interface SignInCameraSource {
  stop: () => void
  start: (onValue: (value: string) => void) => Promise<{ stop: () => void }>
}

// Own both acquisition and decoding so cancellation also releases a late permission result.
export function startSignInCamera(options: {
  acquire: (signal: AbortSignal) => Promise<SignInCameraSource>
  onValue: (value: string) => void
  onError: (error: unknown) => void
  onReady: () => void
}) {
  let stopped = false
  const work = new AbortController()
  let source: SignInCameraSource | undefined
  let controls: { stop: () => void } | undefined
  const stop = () => {
    if (stopped) return
    stopped = true
    work.abort()
    controls?.stop()
    source?.stop()
  }
  const started = (async () => {
    try {
      const acquired = await options.acquire(work.signal)
      if (stopped) {
        acquired.stop()
        return
      }
      source = acquired
      const scanning = await source.start((value) => {
        if (stopped) return
        stop()
        options.onValue(value)
      })
      if (stopped) {
        scanning.stop()
        return
      }
      controls = scanning
      options.onReady()
    } catch (error) {
      if (stopped) return
      stop()
      options.onError(error)
    }
  })()
  return { stop, started }
}

export async function acquireSignInCamera(
  video: HTMLVideoElement,
  signal: AbortSignal,
): Promise<SignInCameraSource> {
  const { BrowserQRCodeReader } = await import('@zxing/browser')
  signal.throwIfAborted()
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' } },
  })
  const reader = new BrowserQRCodeReader()
  return {
    stop: () => {
      for (const track of stream.getTracks()) track.stop()
      if (video.srcObject === stream) video.srcObject = null
    },
    start: (onValue) =>
      reader.decodeFromStream(stream, video, (result) => {
        if (result) onValue(result.getText())
      }),
  }
}

export async function readSignInImage(file: File, signal: AbortSignal): Promise<string> {
  const { BrowserQRCodeReader } = await import('@zxing/browser')
  signal.throwIfAborted()
  const url = URL.createObjectURL(file)
  const image = new Image()
  const release = () => {
    image.src = ''
    URL.revokeObjectURL(url)
  }
  signal.addEventListener('abort', release, { once: true })
  try {
    image.src = url
    await image.decode()
    signal.throwIfAborted()
    return new BrowserQRCodeReader().decodeFromCanvas(imageToCanvas(image)).getText()
  } finally {
    signal.removeEventListener('abort', release)
    release()
  }
}

function imageToCanvas(image: HTMLImageElement) {
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight))
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas is unavailable')
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas
}
