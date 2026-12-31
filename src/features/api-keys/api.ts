import { jsonInit, request } from '../../shared/api/http'

/** 平台唯一的 API Key 的元数据（不含明文）。tenantId 是创建者所在租户，决定它的调用落在哪个租户。 */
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

/** 页面所需的全部信息，一次拿齐。没有 Key 时三项为 null。 */
export interface ApiKeyDetail {
  key: ApiKeyRecord | null
  /** 明文；旧记录（加列前创建）为 null，无法找回。 */
  plainKey: string | null
  /** 可直接粘贴到请求头的用法。 */
  usage: string | null
  /** 平台已有启用中的 Key 时为 false（需先吊销才能重建）。 */
  canCreate: boolean
}

export interface CreateApiKeyResult {
  key: ApiKeyRecord
  plainKey: string
  usage: string
}

const root = '/api/v1/admin/api-keys'

export const apiKeyApi = {
  get(): Promise<ApiKeyDetail> {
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
