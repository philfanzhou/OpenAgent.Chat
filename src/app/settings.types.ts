import type { Ref } from 'vue'
import type { AgentSummary, AuthSession, CurrentUserContext } from '../shared/contracts/types'
import type { useSettings } from './useSettings'

export type SettingsWorkspaceContext = ReturnType<typeof useSettings> & {
  endpoint: string
  statusText: Ref<string>
  authSession: Ref<AuthSession | null>
  currentUser: Ref<CurrentUserContext | null>
  agents: Ref<AgentSummary[]>
  logout: () => Promise<void>
}
