export const LOGIN_HASH = '#/login'
export const FORBIDDEN_HASH = '#/forbidden'
export const WORKSPACE_HASH = '#/workspace'

export function sanitizeReturnHash(value?: string | null): string {
  if (!value || !value.startsWith('#/') || value === LOGIN_HASH || value === FORBIDDEN_HASH || value.startsWith('#/auth/')) {
    return WORKSPACE_HASH
  }
  return value
}
