import type { OwnerTransport } from './contracts.js'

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
