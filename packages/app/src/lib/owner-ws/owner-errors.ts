import type { OwnerErrorDto } from '@codex-web/telemetry/errors'
import { AppLocalError, AppLocalErrorCode } from '@/lib/errors/app-local-error'

export class OwnerRequestError extends Error {
  readonly publicError: OwnerErrorDto
  readonly code: OwnerErrorDto['code']
  readonly params: OwnerErrorDto['params']
  readonly retryable: OwnerErrorDto['retryable']

  constructor(error: OwnerErrorDto, options?: ErrorOptions) {
    super(error.message ?? 'Owner request failed.', options)
    this.name = 'OwnerRequestError'
    this.publicError = error
    this.code = error.code
    this.params = error.params
    this.retryable = error.retryable
  }
}

export class OwnerConnectionError extends AppLocalError {
  readonly closeReason?: string
  readonly closeCode?: number
  readonly wasClean?: boolean
  constructor(
    message: string,
    code: AppLocalErrorCode = AppLocalErrorCode.ownerConnectionUnavailable,
    closeReason?: string,
    closeCode?: number,
    wasClean?: boolean,
  ) {
    super(code, message)
    this.name = 'OwnerConnectionError'
    this.closeReason = closeReason
    this.closeCode = closeCode
    this.wasClean = wasClean
  }
}

export class OwnerLocalRequestError extends AppLocalError {
  constructor(code: AppLocalErrorCode, message: string) {
    super(code, message)
    this.name = 'OwnerLocalRequestError'
  }
}
