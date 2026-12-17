import { jsonInit, request, uploadForm } from '../../shared/api/http'
import type { SkillCatalogItem, SkillInstanceConfig, SkillPackageInstallResponse } from '../../shared/contracts/types'

const root = '/api/v1/admin/skills'

export const api = {
  uploadSkillPackage(agentId: string, file: File): Promise<SkillPackageInstallResponse> {
    return uploadForm<SkillPackageInstallResponse>(`${root}/${encodeURIComponent(agentId)}/packages`, file)
  },

  /** 上传到租户目录；指定 agentId 时归属该 Agent，否则新 Skill 视为通用。 */
  uploadSkillCatalog(file: File, agentId?: string): Promise<{ skill: SkillInstanceConfig; storage: string }> {
    return uploadForm<{ skill: SkillInstanceConfig; storage: string }>(`${root}/packages`, file, agentId ? { agentId } : {})
  },

  /** 设置归属：空数组表示通用，null 表示未归类（不对任何 Agent 生效）。 */
  setSkillAgents(skillId: string, agentIds: string[] | null): Promise<SkillInstanceConfig> {
    return request<SkillInstanceConfig>(`${root}/${encodeURIComponent(skillId)}/agents`, jsonInit('PUT', { agentIds }))
  },

  deleteSkillCatalog(skillId: string): Promise<void> {
    return request<void>(`${root}/${encodeURIComponent(skillId)}`, { method: 'DELETE' })
  },

  listSkills(): Promise<SkillCatalogItem[]> {
    return request<SkillCatalogItem[]>(root)
  },

  getSkill(skillId: string): Promise<SkillCatalogItem> {
    return request<SkillCatalogItem>(`${root}/${encodeURIComponent(skillId)}`)
  },

  getSkillSource(skillId: string): Promise<{ markdown: string }> {
    return request<{ markdown: string }>(`${root}/${encodeURIComponent(skillId)}/source`)
  },

  updateSkillSource(skillId: string, markdown: string): Promise<SkillCatalogItem> {
    return request<SkillCatalogItem>(`${root}/${encodeURIComponent(skillId)}/source`, jsonInit('PUT', { markdown }))
  },

  deleteSkillPackage(agentId: string, skillId: string): Promise<void> {
    return request<void>(`${root}/${encodeURIComponent(agentId)}/${encodeURIComponent(skillId)}`, { method: 'DELETE' })
  }
}
