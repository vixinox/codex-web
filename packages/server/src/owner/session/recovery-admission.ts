import type { OwnerTransport } from './contracts.js'

const RECOVERY_METHODS = new Set([
  'owner.passkey.authentication.options',
  'owner.passkey.authentication.verify',
])

export function isRecoveryRequestBlocked(transport: OwnerTransport, methodName: string) {
  return (
    transport.kind === 'relay' &&
    transport.recoveryOnly === true &&
    !RECOVERY_METHODS.has(methodName)
  )
}

export function isCandidateRequestBlocked(transport: OwnerTransport, methodName: string) {
  return (
    transport.kind === 'relay' &&
    transport.enrollmentCandidate === true &&
    transport.promoted !== true &&
    methodName !== 'owner.enrollment.redeem'
  )
}

export function isInitialAdmissionInvalid(transport: OwnerTransport) {
  return (
    transport.kind === 'relay' &&
    ((!transport.pairedDeviceId && !transport.enrollmentCandidate) ||
      transport.e2eeVerified !== true)
  )
}
