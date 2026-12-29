import { jsonInit, request } from '../../shared/api/http'
import type { ModelChoice, LlmProviderProfile, LlmTestResult } from '../../shared/contracts/types'

const root = '/api/v1/admin/llm'

export const api = {
  availableModels(): Promise<{ models: ModelChoice[] }> {
    return request('/api/v1/agent/models')
  },

  listLlmProfiles(): Promise<LlmProviderProfile[]> {
    return request<LlmProviderProfile[]>(root)
  },

  saveLlmProfile(existingId: string | null, profile: LlmProviderProfile): Promise<LlmProviderProfile> {
    return request<LlmProviderProfile>(`${root}/${encodeURIComponent(existingId ?? profile.id)}${existingId === null ? '?createOnly=true' : ''}`, jsonInit('PUT', profile))
  },

  deleteLlmProfile(id: string): Promise<void> {
    return request<void>(`${root}/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  testLlmProfile(profile: LlmProviderProfile): Promise<LlmTestResult> {
    return request<LlmTestResult>(`${root}/test-connection`, jsonInit('POST', profile))
  }
}
