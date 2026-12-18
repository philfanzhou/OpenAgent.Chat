import { jsonInit, request } from '../../shared/api/http'
import type { AuthSession, CurrentUserContext } from '../../shared/contracts/types'

export const api = {
  getSession(): Promise<AuthSession> {
    return request<AuthSession>('/auth/session')
  },

  passwordLogin(username: string, password: string): Promise<AuthSession & { user: CurrentUserContext }> {
    return request('/auth/login/password', jsonInit('POST', { username, password }))
  },

  beginLogin(): Promise<{ url: string }> {
    return request('/auth/login', { method: 'POST' })
  },

  logout(): Promise<{ url?: string }> {
    return request('/auth/logout', { method: 'POST' })
  },

  getCurrentUser(): Promise<CurrentUserContext> {
    return request<CurrentUserContext>('/api/v1/agent/me')
  },
}
