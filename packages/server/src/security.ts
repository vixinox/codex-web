export function validateOutboundUrl(value: string): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('baseUrl must be an absolute URL')
  }
  if (parsed.username || parsed.password) throw new Error('baseUrl must not contain credentials')
  parsed.hash = ''
  return parsed.toString().replace(/\/$/, '')
}

export function validateProjectName(value: string): string {
  const name = value.trim()
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name) || name === '.' || name === '..') {
    throw new Error('Project name must be a safe directory name')
  }
  return name
}
