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
    title: text('Connect to your Codex Web.', '连接到你的 Codex Web。'),
    savedConnections: text('Saved connections', '已保存的连接'),
    firstConnection: text('Connect this browser', '首次连接'),
    firstConnectionHint: text(
      'Start with a sign-in link. You can use a configured Passkey for later sign-ins.',
      '首次使用登录链接连接，以后可通过已配置的 Passkey 再次登录。',
    ),
    getLink: text('Get a sign-in link', '获取登录链接'),
    openLink: text('Open it in this browser', '在此浏览器打开'),
    scanCode: text('Scan QR code', '扫描二维码'),
    enterLink: text('Enter sign-in link', '输入登录链接'),
    continueLink: text('Continue', '继续'),
    linkLabel: text('Sign-in link', '登录链接'),
    enterLinkHint: text(
      'Paste the complete sign-in link to continue here.',
      '粘贴完整登录链接，即可在当前应用中继续。',
    ),
    scanHint: text(
      'Point your camera at a sign-in QR code, or choose an image saved on this device.',
      '将摄像头对准登录二维码，或选择此设备上保存的二维码图片。',
    ),
    inputInvalid: text(
      'Use a complete sign-in link for this site. Check the link or get a new one.',
      '请使用本站的完整登录链接。请检查链接或重新获取。',
    ),
    cameraStarting: text('Starting camera…', '正在启动摄像头…'),
    cameraPreview: text('Sign-in QR code camera preview', '登录二维码摄像头预览'),
    cameraUnavailable: text(
      'Camera unavailable. Choose a QR image or enter a sign-in link.',
      '摄像头暂不可用，请选择二维码图片或输入登录链接。',
    ),
    cameraDenied: text(
      'Camera access was denied. Allow it in device settings and retry, or use an image or link.',
      '摄像头权限未获允许。可在设备设置中允许后重试，或使用图片、登录链接。',
    ),
    scanPaused: text('Camera paused', '摄像头已暂停'),
    startCamera: text('Start camera', '启动摄像头'),
    chooseImage: text('Choose QR image', '选择二维码图片'),
    imageReading: text('Reading QR image…', '正在识别二维码图片…'),
    imageFailed: text(
      'Could not read a QR code. Choose a clear QR image or enter a sign-in link.',
      '未能识别二维码，请选择清晰的二维码图片或输入登录链接。',
    ),
    passkey: text('Sign in with Passkey', '使用 Passkey 登录'),
    passkeyHint: text(
      'Sign in with your Passkey, or open a new sign-in link.',
      '使用已配置的 Passkey 登录，或打开新的登录链接。',
    ),
    verificationRequired: text(
      'Verify your identity with “Sign in with Passkey”, or use a new sign-in link.',
      '请点击“使用 Passkey 登录”验证身份，或使用新的登录链接。',
    ),
    description: text('Choose a connection to continue.', '选择一个连接，继续使用。'),
    loading: text('Loading saved connections…', '正在读取已保存的连接…'),
    readError: text(
      'Saved connections could not be loaded. Please try again.',
      '暂时无法读取已保存的连接，请重试。',
    ),
    defaultName: text('Saved connection', '已保存的连接'),
    lastConnected: text('Last connected: ', '上次连接：'),
    neverConnected: text('Not connected yet', '尚未连接'),
    connect: text('Open Codex Web', '打开 Codex Web'),
    connecting: text('Connecting…', '正在连接…'),
    verifying: text('Complete identity verification to continue.', '请完成身份验证。'),
    more: (name: string) => text(`More actions for ${name}`, `${name} 的更多操作`),
    test: text('Test connection', '测试连接'),
    testing: text('Testing connection…', '正在测试连接…'),
    testPassed: text('Connection test passed.', '连接测试通过。'),
    reachable: text(
      'Codex Web is reachable. Verify your identity to continue.',
      '可以连接到 Codex Web，请验证身份后继续。',
    ),
    logout: text('Sign out of this connection', '退出此连接'),
    loggedOut: text(
      'Signed out. This connection remains saved in this browser.',
      '已退出，连接信息仍保留在此浏览器中。',
    ),
    remove: text('Remove connection from this browser', '从此浏览器移除连接'),
    removed: text('Connection removed from this browser.', '已从此浏览器移除连接。'),
    storage: text('Connection details are saved in this browser.', '连接信息保存在此浏览器中。'),
    retry: text('Try again', '重试'),
    back: text('Back to sign-in', '返回登录页'),
    signingIn: text('Signing in', '正在登录'),
    signingInDescription: text(
      'Codex Web will open automatically when this is complete.',
      '完成后会自动打开 Codex Web。',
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
      'The connection target’s identity does not match the saved record. Get a new sign-in link to continue.',
      '连接目标的身份与已保存的记录不匹配，请获取新的登录链接。',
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
    help: text('Get a link from the terminal', '从终端获取链接'),
    stepOne: text(
      'Use the link shown in the terminal on the computer running Codex Web. You can also create one on a signed-in device under Settings → Connection → Sign-in link.',
      '在运行 Codex Web 的电脑上，从终端获取登录链接。也可以在已登录设备的 Settings → Connection → Sign-in link 中创建。',
    ),
    stepTwo: text(
      'Scan the QR code or enter the sign-in link below. This also works in the installed app.',
      '在下方扫描二维码或输入登录链接，已安装的应用也可直接登录。',
    ),
    linkHint: text(
      'Each link works once and expires after five minutes. Only open links from a trusted source.',
      '链接五分钟内有效，仅可使用一次。请确认链接来源可信。',
    ),
    helpDetails: text(
      'Keep Codex Web running. In another terminal on the same computer, run this command to create a new link.',
      '保持 Codex Web 运行，在同一台电脑的另一个终端中运行以下命令，获取新的登录链接。',
    ),
    copyCommand: text('Copy command', '复制命令'),
    commandCopied: text('Command copied', '已复制命令'),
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
