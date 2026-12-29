import { jsonInit, request } from '../../shared/api/http'
import type { RuntimeProfile } from '../../shared/contracts/types'

const root = '/api/v1/admin/runtimes'

export const runtimeApi = {
  list: () => request<RuntimeProfile[]>(root),
  available: () => request<RuntimeProfile[]>('/api/v1/agent/runtimes'),
  save: (profile: RuntimeProfile, createOnly = false) => request<RuntimeProfile>(`${root}/${encodeURIComponent(profile.id)}${createOnly ? '?createOnly=true' : ''}`, jsonInit('PUT', profile)),
  remove: (id: string) => request<void>(`${root}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
}
