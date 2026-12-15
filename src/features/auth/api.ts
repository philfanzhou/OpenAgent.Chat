import { jsonInit, request } from '../../shared/api/http'
import type { AuthConfig, CurrentUserContext } from '../../shared/contracts/types'

export const api = {
  getAuthConfig(): Promise<AuthConfig> {
    return request<AuthConfig>('/api/v1/auth/config')
  },

  passwordLogin(username: string, password: string): Promise<AuthConfig> {
    return request<AuthConfig>('/api/v1/auth/password/token', jsonInit('POST', { username, password }))
  },

  beginLogin(): Promise<{ url: string }> {
    return request('/bff/login', { method: 'POST' })
  },

  logout(): Promise<{ url?: string }> {
    return request('/bff/logout', { method: 'POST' })
  },

  getCurrentUser(): Promise<CurrentUserContext> {
    return request<CurrentUserContext>('/api/v1/agent/me')
  },
}
