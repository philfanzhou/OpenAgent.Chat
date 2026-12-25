import { jsonInit, request, uploadForm } from '../../shared/api/http'
import type { SkillCatalogItem, SkillInstanceConfig } from '../../shared/contracts/types'

const root = '/api/v1/admin/skills'

type SkillSource = Pick<SkillInstanceConfig, 'agentIds' | 'status' | 'currentVersion' | 'canEditDefinition'> & { markdown: string }

export const api = {
  /** 直接上传文件不指定状态和绑定，重传时保留原有设置。 */
  uploadSkillCatalog(file: File, agentId?: string | string[], status?: number, currentVersion?: string): Promise<{ skill: SkillInstanceConfig; storage: string }> {
    const fields: Record<string, string | string[]> = {}
    if (Array.isArray(agentId)) fields.agentIds = agentId.length ? agentId : ['']
    else if (agentId) fields.agentId = agentId
    if (status !== undefined) fields.status = String(status)
    if (currentVersion) fields.currentVersion = currentVersion
    return uploadForm(`${root}/packages`, file, fields)
  },

  /** 有完整权限时，可用空数组或 null 恢复通用。 */
  setSkillAgents(skillId: string, agentIds: string[] | null, currentVersion?: string): Promise<SkillInstanceConfig> {
    return request(`${root}/${encodeURIComponent(skillId)}/agents`, jsonInit('PUT', { agentIds, currentVersion }))
  },

  setSkillStatus(skillId: string, status: number, currentVersion: string): Promise<SkillCatalogItem> {
    return request(`${root}/${encodeURIComponent(skillId)}/status`, jsonInit('PUT', { status, currentVersion }))
  },

  deleteSkillCatalog(skillId: string): Promise<void> {
    return request<void>(`${root}/${encodeURIComponent(skillId)}`, { method: 'DELETE' })
  },

  listSkills(): Promise<SkillCatalogItem[]> {
    return request<SkillCatalogItem[]>(root)
  },

  getSkillSource(skillId: string): Promise<SkillSource> {
    return request(`${root}/${encodeURIComponent(skillId)}/source`)
  },

  updateSkillSource(skillId: string, markdown: string, agentIds?: string[], status?: number, currentVersion?: string): Promise<SkillCatalogItem> {
    return request(`${root}/${encodeURIComponent(skillId)}/source`, jsonInit('PUT', { markdown, agentIds, status, currentVersion }))
  },

  deleteSkillPackage(agentId: string, skillId: string): Promise<void> {
    return request<void>(`${root}/${encodeURIComponent(agentId)}/${encodeURIComponent(skillId)}`, { method: 'DELETE' })
  }
}
