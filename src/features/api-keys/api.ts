import { jsonInit, request } from '../../shared/api/http'

/** 一个已签发的 API Key（列表项，不含明文；明文通过 apiKeyApi.get 单独获取）。 */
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

/** 查看详情：含明文。plainKey 为 null 表示该 Key 在"明文可查看"上线前创建，无法找回。 */
export interface ApiKeyDetail {
  apiKeyId: string
  plainKey: string | null
}

const root = '/api/v1/admin/api-keys'

export const apiKeyApi = {
  list(): Promise<ApiKeyRecord[]> {
    return request(root)
  },

  create(input: { name: string; username?: string; scopes?: string; roles?: string; expiresInDays?: number }): Promise<CreateApiKeyResult> {
    return request(root, jsonInit('POST', input))
  },

  async get(id: string): Promise<ApiKeyDetail> {
    try {
      return await request(`${root}/${encodeURIComponent(id)}`)
    } catch (e) {
      // 旧 Key 没有密文，后端返回 404；对用户表达为"无明文"而不是报错。
      if (e instanceof Error && /404|not found/i.test(e.message)) return { apiKeyId: id, plainKey: null }
      throw e
    }
  },

  setEnabled(id: string, isEnabled: boolean): Promise<ApiKeyRecord> {
    return request(`${root}/${encodeURIComponent(id)}/enabled`, jsonInit('PUT', { isEnabled }))
  },

  remove(id: string): Promise<void> {
    return request(`${root}/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
}
