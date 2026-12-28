import { jsonInit, request } from '../../shared/api/http'

/** 一个已签发的 API Key。明文只在创建响应里出现一次，之后只有元数据。 */
export interface ApiKeyRecord {
  apiKeyId: string
  name: string
  userId: string
  tenantId: string
  username?: string | null
  scopes: string
  roles: string
  isEnabled: boolean
  createdAt: string
  expiresAt?: string | null
}

export interface CreateApiKeyResult {
  key: ApiKeyRecord
  /** 明文 Key，仅此一次返回；请立即交付给调用方。 */
  plainKey: string
  /** 可直接粘贴到请求里的用法示例。 */
  usage: string
}

const root = '/api/v1/admin/api-keys'

export const apiKeyApi = {
  list(): Promise<ApiKeyRecord[]> {
    return request(root)
  },

  create(input: { name: string; username?: string; scopes?: string; roles?: string; expiresInDays?: number }): Promise<CreateApiKeyResult> {
    return request(root, jsonInit('POST', input))
  },

  setEnabled(id: string, isEnabled: boolean): Promise<ApiKeyRecord> {
    return request(`${root}/${encodeURIComponent(id)}/enabled`, jsonInit('PUT', { isEnabled }))
  },

  remove(id: string): Promise<void> {
    return request(`${root}/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
}
