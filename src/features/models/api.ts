import { jsonInit, request } from '../../shared/api/http'
import type { LlmProviderProfile, LlmTestResult } from '../../shared/contracts/types'

const root = '/api/v1/admin/llm'

export const api = {
  listLlmProfiles(): Promise<LlmProviderProfile[]> {
    return request<LlmProviderProfile[]>(root)
  },

  saveLlmProfile(id: string, profile: LlmProviderProfile): Promise<LlmProviderProfile> {
    return request<LlmProviderProfile>(`${root}/${encodeURIComponent(id)}`, jsonInit('PUT', profile))
  },

  deleteLlmProfile(id: string): Promise<void> {
    return request<void>(`${root}/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  testLlmProfile(profile: LlmProviderProfile): Promise<LlmTestResult> {
    return request<LlmTestResult>(`${root}/test-connection`, jsonInit('POST', profile))
  }
}
