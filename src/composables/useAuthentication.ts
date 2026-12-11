import { api } from '../features/diagnostics/api'
import { useAuthentication as useAuth, type AuthenticationOptions } from '../features/auth/useAuthentication'

export function useAuthentication(options: Omit<AuthenticationOptions, 'health'>) {
  return useAuth({ ...options, health: api.health })
}
