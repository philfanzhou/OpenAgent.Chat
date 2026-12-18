import { describe, expect, it } from 'vitest'
import { sanitizeReturnHash, WORKSPACE_HASH } from './features/auth/auth'

describe('authentication flow', () => {
  it('rejects external and authentication return routes', () => {
    expect(sanitizeReturnHash('https://evil.example')).toBe(WORKSPACE_HASH)
    expect(sanitizeReturnHash('#/login')).toBe(WORKSPACE_HASH)
    expect(sanitizeReturnHash('#/auth/callback')).toBe(WORKSPACE_HASH)
    expect(sanitizeReturnHash('#/forbidden')).toBe(WORKSPACE_HASH)
    expect(sanitizeReturnHash('#/conversation/123')).toBe('#/conversation/123')
  })
})
