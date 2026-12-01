import { isOwnerErrorDto, TelemetryErrorCode } from '@codex-web/telemetry/errors'
import { AppLocalError, AppLocalErrorCode } from '@/lib/errors/app-local-error'
import { presentAppError } from '@/lib/errors/presentation'
import type { ConnectionProfileSummary } from '@/lib/remote/device-key-store'

export function canResumeConnection(profile: ConnectionProfileSummary, now = Date.now()) {
  return (
    profile.paired &&
    profile.hasSession &&
    profile.sessionExpiresAt !== null &&
    Date.parse(profile.sessionExpiresAt) > now
  )
}

export function signInCopy(locale: string) {
  const text = (en: string, zh: string) => (locale.toLowerCase().startsWith('zh') ? zh : en)
  return {
    title: text('Connect to your remote workspace.', '连接你的远程工作台。'),
    savedConnections: text('Saved connections', '已保存的连接'),
    newBrowser: text('Use in a new browser', '在新浏览器中使用'),
    firstConnection: text('Connect this browser', '连接此浏览器'),
    firstConnectionHint: text(
      'Use a sign-in link for your first connection. Once this browser is registered, you can sign in again with a Passkey.',
      '首次连接需要登录链接。完成登记后，可使用 Passkey 再次登录。',
    ),
    getLink: text('Get a sign-in link', '获取登录链接'),
    openLink: text('Open it in this browser', '在此浏览器打开'),
    passkey: text('Sign in with Passkey', '使用 Passkey 登录'),
    passkeyHint: text(
      'Use your configured Passkey to verify your identity, or sign in with a new link.',
      '使用已配置的 Passkey 验证身份，或通过新的登录链接登录。',
    ),
    verificationRequired: text(
      'Verify your identity with “Sign in with Passkey”, or use a new sign-in link.',
      '请点击“使用 Passkey 登录”验证身份，或使用新的登录链接。',
    ),
    description: text(
      'Choose a saved connection to continue to your workspace.',
      '选择已保存的连接，继续使用你的工作台。',
    ),
    loading: text('Loading saved connections…', '正在读取已保存的连接…'),
    readError: text(
      'Saved connections could not be loaded. Please try again.',
      '暂时无法读取已保存的连接，请重试。',
    ),
    defaultName: text('Saved connection', '已保存的连接'),
    lastConnected: text('Last connected: ', '上次连接：'),
    neverConnected: text('Not connected yet', '尚未连接'),
    connect: text('Open workspace', '进入工作台'),
    connecting: text('Connecting…', '正在连接…'),
    verifying: text('Complete identity verification to continue.', '请完成身份验证。'),
    more: (name: string) => text(`More actions for ${name}`, `${name} 的更多操作`),
    test: text('Test connection', '测试连接'),
    testing: text('Testing connection…', '正在测试连接…'),
    testPassed: text('Connection test passed.', '连接测试通过。'),
    reachable: text(
      'Your workspace is reachable, but identity verification is required to continue.',
      '工作台可连接，但需要验证身份后才能进入。',
    ),
    logout: text('Sign out of this connection', '退出此连接的会话'),
    loggedOut: text(
      'Signed out of this connection. Its details remain saved in this browser.',
      '已退出此连接的会话，连接信息仍保留在此浏览器中。',
    ),
    remove: text('Remove connection from this browser', '从此浏览器移除连接'),
    removed: text('Connection removed from this browser.', '已从此浏览器移除连接。'),
    storage: text('Connection details are saved in this browser.', '连接信息保存在此浏览器中。'),
    retry: text('Try again', '重试'),
    back: text('Back to sign-in', '返回入口'),
    signingIn: text('Signing in', '正在登录'),
    signingInDescription: text(
      'Your workspace will open automatically when this is complete.',
      '完成后会自动打开工作台。',
    ),
    linkFailed: text('Unable to sign in', '暂时无法登录'),
    linkError: text(
      'Unable to sign in. Try again or get a new sign-in link.',
      '暂时无法登录，请重试或获取新的登录链接。',
    ),
    invalidLink: text(
      'This link is no longer valid. Get a new sign-in link to continue.',
      '此链接已失效，请获取新的登录链接。',
    ),
    connectionError: text(
      'Unable to connect. Try again or review the error details.',
      '暂时无法连接，请重试或查看错误详情。',
    ),
    needsLink: text(
      'This connection needs a new sign-in link. Get one from a signed-in device or the computer running Codex Web.',
      '此连接需要新的登录链接。请从已登录设备或运行 Codex Web 的电脑获取。',
    ),
    identityMismatch: text(
      'The workspace identity does not match this saved connection. Get a new sign-in link to continue.',
      '工作台身份与已保存的连接不匹配，请获取新的登录链接。',
    ),
    sessionExpired: text(
      'The saved session expired. Verify your identity again or use a new sign-in link.',
      '已保存的会话已失效，请重新验证身份或使用新的登录链接。',
    ),
    verificationIncomplete: text(
      'Verification was not completed. You can try again.',
      '验证未完成，你可以再试一次。',
    ),
    passkeyUnavailable: text(
      'No remote Passkey is configured. Set one up on a signed-in device, or use a new sign-in link.',
      '尚未配置远程 Passkey。请在已登录设备上配置，或使用新的登录链接。',
    ),
    help: text('View detailed steps', '查看详细步骤'),
    stepOne: text(
      'On a signed-in device, create a link under Settings → Connection → Sign-in link. You can also use the CLI on the computer running Codex Web.',
      '在已登录设备的“设置 → Connection → Sign-in link”中创建登录链接；也可在运行 Codex Web 的电脑上使用 CLI 获取。',
    ),
    stepTwo: text(
      'Open the link in this browser, or scan its QR code with your device and open it in the browser you want to sign in.',
      '在此浏览器打开登录链接，或使用设备系统扫描登录二维码后在目标浏览器打开。',
    ),
    linkHint: text(
      'Sign-in links work once and expire after five minutes. Only open links you created or whose source you have verified.',
      '登录链接仅可使用一次，五分钟内有效。请只打开你自己生成或确认来源的链接。',
    ),
    helpDetails: text(
      'In Connection settings, select “Create sign-in link”, then use “Copy link” to send it to your target device. Open it in the browser you want to sign in. If no signed-in device is available, use the CLI on the computer running Codex Web.',
      '在 Connection 设置中点击“Create sign-in link”，使用“Copy link”将链接发送到目标设备，并在希望登录的浏览器中打开。如果没有可用的已登录设备，请回到运行 Codex Web 的电脑，使用 CLI 获取登录链接。',
    ),
  }
}

export type SignInFeedback = { message: string; error?: boolean; retryable?: boolean }

export function presentSignInError(
  cause: unknown,
  fallback: string,
  locale: string,
): SignInFeedback {
  const copy = signInCopy(locale)
  const publicError = isOwnerErrorDto(cause)
    ? cause
    : typeof cause === 'object' &&
        cause !== null &&
        'publicError' in cause &&
        isOwnerErrorDto(cause.publicError)
      ? cause.publicError
      : null
  if (publicError) {
    const invalidLink = publicError.code === TelemetryErrorCode.ownerEnrollmentTicketInvalid
    return {
      message: invalidLink
        ? [copy.invalidLink, publicError.message, publicError.details].filter(Boolean).join('\n')
        : presentAppError(cause, fallback, locale),
      error: true,
      retryable: !invalidLink,
    }
  }
  if (cause instanceof AppLocalError) {
    if (cause.code === AppLocalErrorCode.ownerAuthPasskeyRequired)
      return { message: copy.passkeyUnavailable, error: true }
    if (cause.code === AppLocalErrorCode.ownerRequestCancelled)
      return { message: copy.verificationIncomplete, error: true }
    return { message: presentAppError(cause, fallback, locale), error: true }
  }
  if (cause instanceof DOMException && cause.name === 'NotAllowedError')
    return { message: copy.verificationIncomplete, error: true }
  return {
    message: cause instanceof Error && cause.message ? `${fallback}\n${cause.message}` : fallback,
    error: true,
    retryable: true,
  }
}
