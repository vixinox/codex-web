import { isIP } from 'node:net'

export type IpRange = { family: 4 | 6; prefix: number; value: bigint }

export function parseIpRange(value: string): IpRange | null {
  const [address, rawPrefix, extra] = value.split('/')
  if (extra !== undefined || !address || rawPrefix === '') return null
  const family = isIP(address)
  if (family !== 4 && family !== 6) return null
  const bits = family === 4 ? 32 : 128
  const prefix = rawPrefix === undefined ? bits : Number(rawPrefix)
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits) return null
  const parsed = parseAddress(address, family)
  if (parsed === null) return null
  const mask = prefix === 0 ? 0n : ((1n << BigInt(prefix)) - 1n) << BigInt(bits - prefix)
  return { family: family, prefix, value: parsed & mask }
}

export function normalizeAddress(value: string): string | null {
  const family = isIP(value)
  if (family !== 4 && family !== 6) return null
  const parsed = parseAddress(value, family)
  if (parsed === null) return null
  if (family === 6 && parsed >> 32n === 0xffffn)
    return `${Number((parsed >> 24n) & 255n)}.${Number((parsed >> 16n) & 255n)}.${Number((parsed >> 8n) & 255n)}.${Number(parsed & 255n)}`
  if (family === 4)
    return [24n, 16n, 8n, 0n].map((shift) => Number((parsed >> shift) & 255n)).join('.')
  return Array.from({ length: 8 }, (_, index) => {
    const shift = BigInt((7 - index) * 16)
    return Number((parsed >> shift) & 0xffffn).toString(16)
  }).join(':')
}

export function addressInRanges(address: string, ranges: readonly IpRange[]): boolean {
  const family = isIP(address)
  if (!family) return false
  const parsed = parseAddress(address, family)
  if (parsed === null) return false
  return ranges.some((range) => {
    if (range.family !== family) return false
    const bits = family === 4 ? 32 : 128
    const mask =
      range.prefix === 0 ? 0n : ((1n << BigInt(range.prefix)) - 1n) << BigInt(bits - range.prefix)
    return (parsed & mask) === range.value
  })
}

export function sourceRateKey(address: string): string | null {
  const normalized = normalizeAddress(address)
  if (!normalized) return null
  const family = isIP(normalized)
  const value = parseAddress(normalized, family)
  if (value === null) return null
  if (family === 4) return normalized
  const mask = ((1n << 64n) - 1n) << 64n
  return `v6/${(value & mask).toString(16)}`
}

export function resolveRequestSource(
  peerAddress: string,
  forwardedFor: readonly string[],
  trustedProxies: readonly IpRange[],
): string | null {
  const peer = normalizeAddress(peerAddress)
  if (!peer) return null
  if (!addressInRanges(peer, trustedProxies)) return peer
  if (forwardedFor.length !== 1) return null
  const chain = forwardedFor[0].split(',').map((part) => normalizeAddress(part.trim()))
  if (!chain.length || chain.length > 16 || chain.some((address) => !address)) return null
  let candidate = peer
  for (let index = chain.length - 1; index >= 0; index--) {
    if (!addressInRanges(candidate, trustedProxies)) break
    candidate = chain[index]!
  }
  return candidate
}

function parseAddress(value: string, family: number): bigint | null {
  if (family === 4) {
    return value
      .split('.')
      .reduce<bigint>((result, part) => (result << 8n) | BigInt(Number(part)), 0n)
  }
  if (value.includes('.')) {
    const lastColon = value.lastIndexOf(':')
    const ipv4 = parseAddress(value.slice(lastColon + 1), 4)
    if (ipv4 === null) return null
    const high = Number((ipv4 >> 16n) & 0xffffn).toString(16)
    const low = Number(ipv4 & 0xffffn).toString(16)
    value = `${value.slice(0, lastColon)}:${high}:${low}`
  }
  const halves = value.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves[1] ? halves[1].split(':') : []
  const groups =
    halves.length === 1
      ? left
      : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right]
  if (groups.length !== 8 || groups.some((group) => !/^[\da-f]{1,4}$/iu.test(group))) return null
  return groups.reduce<bigint>((result, group) => (result << 16n) | BigInt(`0x${group}`), 0n)
}
