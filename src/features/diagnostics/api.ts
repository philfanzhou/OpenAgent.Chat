import { request, send } from '../../shared/api/http'
import type { HealthReport, LlmInteractionRecord } from '../../shared/contracts/types'

export function fetchHealthReport(): Promise<HealthReport> {
  return request<HealthReport>('/health/report')
}

export function fetchEngineReport(): Promise<HealthReport> {
  return request<HealthReport>('/api/v1/agent/health-report')
}

export const api = {
  async health(path: '/health' | '/ready'): Promise<void> {
    await send(path)
  },

  listLlmInteractions(conversationId: string, skip = 0, take = 200): Promise<LlmInteractionRecord[]> {
    return request<LlmInteractionRecord[]>(`/api/v1/agent/conversations/${encodeURIComponent(conversationId)}/llm-interactions?skip=${skip}&take=${take}`)
  }
}
