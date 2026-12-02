import type { OwnerTransport } from './contracts.js'

export class VirtualOwnerTransport implements OwnerTransport {
  readonly kind = 'relay' as const
  pairedDeviceId: string
  readonly e2eeVerified = true
  recoveryOnly: boolean
  clientPublicKey?: string
  promote?: (deviceId: string, clientToken: string) => void
  promoted = false
  enrollmentCandidate = false
  enrollmentReference?: string
  private readonly sendFrame: (frame: string | Uint8Array) => void
  private readonly closeTransport: (code?: number, reason?: string) => void
  private readonly messageListeners = new Set<(frame: string | Uint8Array) => void>()
  private readonly closeListeners = new Set<(reason?: string) => void>()
  private closed = false

  constructor(
    pairedDeviceId: string,
    send: (frame: string | Uint8Array) => void,
    close: (code?: number, reason?: string) => void,
    recoveryOnly = false,
  ) {
    this.pairedDeviceId = pairedDeviceId
    this.recoveryOnly = recoveryOnly
    this.completeRecovery = () => {
      this.recoveryOnly = false
    }
    this.sendFrame = send
    this.closeTransport = close
  }

  completeRecovery?: () => void

  send(frame: string | Uint8Array) {
    if (this.closed) return
    this.sendFrame(frame)
  }

  close(code?: number, reason?: string) {
    if (this.closed) return
    this.closed = true
    this.closeTransport(code, reason)
    for (const listener of this.closeListeners) listener(reason)
    this.messageListeners.clear()
    this.closeListeners.clear()
  }

  onMessage(listener: (frame: string | Uint8Array) => void) {
    if (this.closed) return () => undefined
    this.messageListeners.add(listener)
    return () => this.messageListeners.delete(listener)
  }

  onClose(listener: (reason?: string) => void) {
    if (this.closed) {
      listener()
      return () => undefined
    }
    this.closeListeners.add(listener)
    return () => this.closeListeners.delete(listener)
  }

  receive(frame: string | Uint8Array) {
    if (this.closed) return
    for (const listener of this.messageListeners) listener(frame)
  }
}
