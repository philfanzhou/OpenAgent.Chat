import { jsonInit, request } from '../../shared/api/http'
import type { AuthConfig, AuthTokenResponse, CurrentUserContext } from '../../shared/contracts/types'

const root = '/api/v1/auth'

export const api = {
  getAuthConfig(): Promise<AuthConfig> {
    return request<AuthConfig>(`${root}/config`)
  },

  passwordLogin(username: string, password: string): Promise<AuthTokenResponse> {
    return request<AuthTokenResponse>(`${root}/password/token`, jsonInit('POST', { username, password }))
  },

  getCurrentUser(): Promise<CurrentUserContext> {
    return request<CurrentUserContext>('/api/v1/agent/me')
  }
}
