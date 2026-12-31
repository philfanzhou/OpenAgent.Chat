import { jsonInit, request } from '../../shared/api/http'
import type { AuthSession, CurrentUserContext } from '../../shared/contracts/types'

type Challenge = { proof: string; actions: string[] }

export const api = {
  handoff(): Promise<AuthSession> {
    return request('/auth/inline/start', {
      method: 'POST', headers: { 'X-OpenAgent-Handoff': '1', 'X-OpenAgent-Background': '1' },
    })
  },

  startInline(): Promise<Challenge> {
    return request('/auth/inline/start', { method: 'POST' })
  },

  continueInline(proof: string, step: Record<string, string>): Promise<Challenge | AuthSession> {
    return request('/auth/inline/continue', {
      ...jsonInit('POST', step),
      headers: { 'Content-Type': 'application/json', 'X-OpenAgent-Attempt': proof },
    })
  },

  cancelInline(proof: string): Promise<void> {
    return request('/auth/inline/cancel', { method: 'POST', headers: { 'X-OpenAgent-Attempt': proof } })
  },

  getSession(): Promise<AuthSession> {
    return request<AuthSession>('/auth/session')
  },

  passwordLogin(username: string, password: string): Promise<AuthSession & { user: CurrentUserContext }> {
    return request('/auth/login/password', jsonInit('POST', { username, password }))
  },

  beginLogin(silent = false): Promise<{ url: string }> {
    return request(silent ? '/auth/login?silent=1' : '/auth/login', { method: 'POST' })
  },

  logout(): Promise<{ url?: string }> {
    return request('/auth/logout', { method: 'POST' })
  },

  getCurrentUser(): Promise<CurrentUserContext> {
    return request<CurrentUserContext>('/api/v1/agent/me')
  },
}
