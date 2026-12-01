import { activeBaseUrl, normalizeBaseUrl, requireBaseUrl } from '../../shared/api/http'

const tokenStorageKey = 'openagent.auth.access-token'
const tokenTypeStorageKey = 'openagent.auth.token-type'
const tokenExpiryStorageKey = 'openagent.auth.expires-at'
const tokenEndpointStorageKey = 'openagent.auth.endpoint'
const refreshTokenStorageKey = 'openagent.auth.refresh-token'

export function getAccessToken(): string {
  const expiresAt = Number(sessionStorage.getItem(tokenExpiryStorageKey) || 0)
  if (expiresAt > 0 && Date.now() >= expiresAt) {
    clearExpiredAccessToken()
    return ''
  }
  const tokenEndpoint = sessionStorage.getItem(tokenEndpointStorageKey)
  if (tokenEndpoint && tokenEndpoint !== normalizeBaseUrl(activeBaseUrl())) return ''
  return sessionStorage.getItem(tokenStorageKey) || ''
}

export function getTokenType(): string {
  return sessionStorage.getItem(tokenTypeStorageKey) || ''
}

export function getAccessTokenExpiresAt(): number {
  return Number(sessionStorage.getItem(tokenExpiryStorageKey) || 0)
}

export function getRefreshToken(): string {
  const tokenEndpoint = sessionStorage.getItem(tokenEndpointStorageKey)
  if (tokenEndpoint && tokenEndpoint !== normalizeBaseUrl(activeBaseUrl())) return ''
  return sessionStorage.getItem(refreshTokenStorageKey) || ''
}

export function setRefreshToken(value: string): void {
  if (value.trim()) sessionStorage.setItem(refreshTokenStorageKey, value.trim())
  else sessionStorage.removeItem(refreshTokenStorageKey)
}

export function setAccessToken(value: string, tokenType = 'Basic', expiresIn?: number): void {
  if (value.trim()) {
    sessionStorage.setItem(tokenStorageKey, value.trim())
    sessionStorage.setItem(tokenTypeStorageKey, tokenType.trim() || 'Basic')
    sessionStorage.setItem(tokenEndpointStorageKey, normalizeBaseUrl(requireBaseUrl()))
    if (expiresIn && Number.isFinite(expiresIn) && expiresIn > 0) {
      sessionStorage.setItem(tokenExpiryStorageKey, String(Date.now() + expiresIn * 1000))
    } else {
      sessionStorage.removeItem(tokenExpiryStorageKey)
    }
  } else {
    clearAuthentication()
  }
}

export function clearAuthentication(): void {
  clearExpiredAccessToken()
  sessionStorage.removeItem(refreshTokenStorageKey)
}

function clearExpiredAccessToken(): void {
  sessionStorage.removeItem(tokenStorageKey)
  sessionStorage.removeItem(tokenTypeStorageKey)
  sessionStorage.removeItem(tokenExpiryStorageKey)
}
