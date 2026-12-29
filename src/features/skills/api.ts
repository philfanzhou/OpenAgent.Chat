import { jsonInit, request, uploadForm } from '../../shared/api/http'
import type { SkillCatalogItem, SkillInstanceConfig } from '../../shared/contracts/types'

const root = '/api/v1/admin/skills'

type SkillSource = Pick<SkillInstanceConfig, 'agentIds' | 'status' | 'currentVersion' | 'canEditDefinition'> & { markdown: string }

export const api = {
  /** 直接上传文件不指定状态和绑定，重传时保留原有设置。 */
  uploadSkillCatalog(file: File, agentIds?: string[], status?: number, currentVersion?: string, createOnly = false): Promise<{ skill: SkillInstanceConfig; storage: string }> {
    const fields: Record<string, string | string[]> = {}
    if (agentIds) fields.agentIds = agentIds.length ? agentIds : ['']
    if (status !== undefined) fields.status = String(status)
    if (currentVersion) fields.currentVersion = currentVersion
    if (createOnly) fields.createOnly = 'true'
    return uploadForm(`${root}/packages`, file, fields)
  },

  /** 有完整权限时，可用空数组或 null 恢复通用。 */
  setSkillAgents(skillId: string, agentIds: string[] | null, currentVersion?: string): Promise<SkillInstanceConfig> {
    return request(`${root}/${encodeURIComponent(skillId)}/agents`, jsonInit('PUT', { agentIds, currentVersion }))
  },

  setSkillStatus(skillId: string, status: number, currentVersion: string): Promise<SkillCatalogItem> {
    return request(`${root}/${encodeURIComponent(skillId)}/status`, jsonInit('PUT', { status, currentVersion }))
  },

  deleteSkillCatalog(skillId: string, currentVersion: string, sha256?: string | null): Promise<void> {
    const query = new URLSearchParams({ currentVersion, sha256: sha256 ?? '' })
    return request<void>(`${root}/${encodeURIComponent(skillId)}?${query}`, { method: 'DELETE' })
  },

  listSkills(agentId?: string): Promise<SkillCatalogItem[]> {
    return request<SkillCatalogItem[]>(root + (agentId ? '?agentId=' + encodeURIComponent(agentId) : ''))
  },

  getSkillSource(skillId: string): Promise<SkillSource> {
    return request(`${root}/${encodeURIComponent(skillId)}/source`)
  },

  updateSkillSource(skillId: string, markdown: string, agentIds?: string[], status?: number, currentVersion?: string): Promise<SkillCatalogItem> {
    return request(`${root}/${encodeURIComponent(skillId)}/source`, jsonInit('PUT', { markdown, agentIds, status, currentVersion }))
  },
}
