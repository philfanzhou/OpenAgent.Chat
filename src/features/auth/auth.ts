export const LOGIN_HASH = '#/login'
export const WORKSPACE_HASH = '#/workspace'

export function sanitizeReturnHash(value?: string | null): string {
  if (!value || !value.startsWith('#/') || value === LOGIN_HASH || value === '#/forbidden' || value.startsWith('#/auth/')) {
    return WORKSPACE_HASH
  }
  return value
}

// Remove credentials left behind by a pre-server build in the same tab.
export function clearLegacyAuth(): void {
  for (const key of ['access-token', 'refresh-token', 'token-type', 'expires-at', 'endpoint',
    'oidc-state', 'pkce-verifier', 'return-hash', 'oidc-id-token', 'oidc-reauthentication-required']) {
    sessionStorage.removeItem('openagent.auth.' + key)
  }
}
