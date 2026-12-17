import type { Ref } from 'vue'
import type { AgentSummary, AuthSession, CurrentUserContext } from '../shared/contracts/types'
import type { useSettings } from './useSettings'

export type SettingsDialogContext = ReturnType<typeof useSettings> & {
  endpoint: string
  statusText: Ref<string>
  authSession: Ref<AuthSession | null>
  currentUser: Ref<CurrentUserContext | null>
  agents: Ref<AgentSummary[]>
  selectedAgentId: Ref<string>
  logout: () => Promise<void>
  testHealth: (path: '/health' | '/ready') => Promise<void>
}
