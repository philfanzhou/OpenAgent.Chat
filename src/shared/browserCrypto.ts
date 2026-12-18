function randomSource(): Crypto {
  const value = globalThis.crypto
  if (!value || typeof value.getRandomValues !== 'function') {
    throw new Error('当前页面不支持安全随机数，请使用 HTTPS 或更新浏览器后重试。')
  }
  return value
}

export function randomUuid(): string {
  const value = randomSource()
  if (typeof value.randomUUID === 'function') return value.randomUUID()

  const bytes = new Uint8Array(16)
  value.getRandomValues(bytes)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
