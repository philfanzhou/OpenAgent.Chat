export const LOGIN_HASH = '#/login'
export const WORKSPACE_HASH = '#/workspace'

export function sanitizeReturnHash(value?: string | null): string {
  if (!value || !value.startsWith('#/') || value === LOGIN_HASH || value === '#/forbidden' || value.startsWith('#/auth/')) {
    return WORKSPACE_HASH
  }
  return value
}
