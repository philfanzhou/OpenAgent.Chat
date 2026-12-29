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

/** 列表筛选条件。空值表示不过滤；时间为 ISO 字符串。 */
export interface ApiKeyFilter {
  name?: string
  /** enabled | disabled | '' (all) */
  status?: '' | 'enabled' | 'disabled'
  /** never | active | expired | '' (all) */
  expired?: '' | 'never' | 'active' | 'expired'
  createdFrom?: string
  createdTo?: string
}

/** 分页列表：每页固定 10 条，最多 10 页；total 是过滤后的总数。 */
export interface ApiKeyPage {
  items: ApiKeyRecord[]
  total: number
  page: number
  pageSize: number
  maxPages: number
  /** 每租户 Key 上限（100）。创建前用它禁用「新建」。 */
  limit: number
}

export const API_KEY_PAGE_SIZE = 10
export const API_KEY_MAX_PAGES = 10

const root = '/api/v1/admin/api-keys'

function buildQuery(filter: ApiKeyFilter, page: number): string {
  const q = new URLSearchParams()
  q.set('page', String(page))
  if (filter.name?.trim()) q.set('name', filter.name.trim())
  if (filter.status) q.set('status', filter.status)
  if (filter.expired) q.set('expired', filter.expired)
  if (filter.createdFrom) q.set('createdFrom', filter.createdFrom)
  if (filter.createdTo) q.set('createdTo', filter.createdTo)
  const s = q.toString()
  return s ? `?${s}` : ''
}

export const apiKeyApi = {
  list(filter: ApiKeyFilter = {}, page = 1): Promise<ApiKeyPage> {
    return request(`${root}${buildQuery(filter, page)}`)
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
