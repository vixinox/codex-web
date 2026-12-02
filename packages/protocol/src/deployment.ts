/** Public deployment defaults shared by the browser build and Owner startup. */
export const DEFAULT_REMOTE_DEPLOYMENT = {
  appOrigin: 'https://codex.vixinox.com',
  relayUrl: 'wss://relay.vixinox.com/ws',
} as const

export const REMOTE_APP_DESCRIPTOR = {
  service: 'codex-web-app',
  protocolVersion: 2,
  relayUrl: DEFAULT_REMOTE_DEPLOYMENT.relayUrl,
} as const
