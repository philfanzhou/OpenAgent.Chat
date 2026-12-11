/** 配置 ID 允许的字符集：字母、数字、点、下划线与短横线，且首字符不能是点或短横线。 */
const CONFIG_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/

/** 判断配置 ID 是否符合命名规则（供 Agent / LLM / RAG 等配置 ID 校验复用）。 */
export function isSafeConfigId(id: string): boolean {
  return CONFIG_ID_PATTERN.test(id)
}
