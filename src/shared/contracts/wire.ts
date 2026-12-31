export type ConversationStatus = 'Running' | 'Completed' | 'Failed' | 'Cancelled' | 'Interrupted' | number
export const AUTO_AGENT_ID = '__auto__'

export interface AgentSummary {
  tenantId: string
  agentId: string
  name: string
  description: string
  status: number
  currentVersion: string
  hasEmbeddedModel?: boolean
  /** Agent 的默认模型连接；未设置或引用已失效时为空。 */
  defaultLlmProfileId?: string | null
}

export interface CurrentUserContext {
  canManageSettings?: boolean
  initialAdministrator?: string | null
  canManageAgentRoles?: boolean
  ssoIdentity?: { issuer: string; subject: string } | null
  userId: string
  username?: string
  email?: string
  tenantId?: string
  roles: string[]
  groups: string[]
  audience: string[]
  isAuthenticated: boolean
}

/** 会话消息元数据（后端 ConversationMessageMetadata 的 wire 形态，camelCase）。 */
export interface ConversationMessageMetadata {
  contextWindow?: ContextWindowSnapshot | null
  llmProfileId?: string | null
  files?: MessageFileMetadata[] | null
  reasoning?: string | null
  /** 中止/失败状态：ConversationStatus 的字符串名（'Cancelled' / 'Failed'）。 */
  executionStatus?: string | null
  /** 持久化的执行失败原因（刷新重载后错误卡片的数据来源）。 */
  error?: MessageErrorMetadata | null
  /** 工具调用参数的原始 JSON 字符串，展示时按需解析。 */
  toolArguments?: string | null
  /** 未知键逃生舱（含载荷解析失败时保留的原始键值）。 */
  extensions?: Record<string, string> | null
}

/** 后端 MessageErrorMetadata：失败标题 + 可执行建议 + 排查用 TraceId。 */
export interface MessageErrorMetadata {
  title?: string | null
  detail?: string | null
  traceId?: string | null
  /** AgentErrorCode 符号名（如 LlmAuthFailed），用于严重级别与样式；历史数据缺失。 */
  code?: string | null
}

/** 消息附件的持久化描述（后端 MessageFileMetadata）。 */
export interface MessageFileMetadata {
  fileId: string
  fileName: string
  mediaType: string
  length: number
  objectKey?: string | null
}

export interface PlanStep {
  step: string
  status: 'pending' | 'in_progress' | 'completed'
}

/** update_plan 工具结果 / plan_updated 事件的计划快照（模型每次全量重发）。 */
export interface PlanSnapshot {
  plan: PlanStep[]
  completed: number
  total: number
}

export interface ConversationMessageDto {
  messageId: string
  sequence: number
  role: string
  content: string
  toolCallId?: string
  toolName?: string
  idempotencyKey?: string
  timestamp: string
  /** 产生该消息的轮次追溯键（X-Trace-Id），历史消息可能缺失。 */
  traceId?: string
  metadata?: ConversationMessageMetadata
  fileIds?: string[]
  tokenUsage?: TokenUsage
  modelId?: string
}

export interface FileAsset {
  fileId: string
  tenantId: string
  ownerUserId: string
  fileName: string
  mediaType: string
  length: number
  sha256: string
  objectKey: string
  source: 'UserUpload' | 'Agent' | 'Skill' | number
  state: 'Pending' | 'Ready' | 'Failed' | number
  createdAt: string
}

export type ConversationTurnDto = import('./turns').ExecutionTurn

/** 工具审批记录（后端 ToolApprovalDto 的 wire 形态，camelCase）。 */
export interface ToolApprovalDto {
  approvalId: string
  tenantId?: string
  userId?: string
  conversationId?: string
  /** 产生该审批的轮次追溯键（X-Trace-Id），历史记录可能缺失。 */
  turnId?: string
  toolName: string
  callId?: string
  /** 能力域构造的 JSON 预览字符串（如 send_email 的 {to,cc,subject,body}），展示时按需 pretty-print。 */
  previewJson: string
  /** 数字枚举（与轮次的字符串状态不同）：0=Pending 1=Approved 2=Denied 3=Timeout 4=Cancelled。 */
  state: number
  /** 数字枚举：0=NotExecuted 1=Executed 2=Failed。 */
  execution: number
  createdAt: string
  expiresAt?: string | null
  decidedBy?: string | null
  decidedAt?: string | null
  executionError?: string | null
}

export type BranchOperation = 'branch' | 'edit' | 'regenerate'
export interface BranchSource { conversationId: string; messageId: string; operation: BranchOperation }

export interface ConversationRecordDto {
  branchSource?: BranchSource
  turns?: ConversationTurnDto[]
  conversationId: string
  tenantId: string
  userId: string
  agentId?: string
  /** ConversationType 数值形态（0=User），始终序列化。 */
  type: number
  status: ConversationStatus
  /** 乐观并发版本，始终序列化。 */
  version: number
  pinned?: boolean
  favorite?: boolean
  archived?: boolean
  isDeletedByUser: boolean
  deletedAt?: string | null
  traceId?: string | null
  createdAt: string
  updatedAt: string
  lastMessageAt: string
  messageCount: number
  title?: string
  messages?: ConversationMessageDto[]
  contextSummaries?: ContextSummaryDto[]
}

export interface ContextSummaryDto {
  modelId?: string | null
  windowBefore?: ContextWindowSnapshot | null
  windowAfter?: ContextWindowSnapshot | null
  windowBeforeAt?: string | null
  windowAfterAt?: string | null
  isRuntimeEvent?: boolean
  runtimeSessionId?: string | null
  runtimeCompactionId?: string | null
  traceId?: string | null
  compressionId: string
  strategy: string
  trigger: 'Automatic' | 'Manual' | string
  status: 'Succeeded' | 'Skipped' | 'Failed' | string
  summary?: string | null
  result?: string | null
  error?: string | null
  lastCompressedAt: string
  compressedMessageCount: number
  originalStartSequence: number
  originalEndSequence: number
  originalTokenCount: number
  tokenCount: number
  originalHistoryRestored: boolean
  sourceEndSequence: number
  compactedMessages?: ConversationMessageDto[]
}

export interface ContextWindowSnapshot {
  used: number
  size: number
  source: string
}

export interface TokenUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  cachedInputTokens?: number | null
  reasoningTokens?: number | null
}

/** 一次大模型交互的完整脱敏日志（后端 llm_interaction_logs 记录）。 */
export interface LlmInteractionRecord {
  interactionId: string
  tenantId: string
  userId: string
  conversationId?: string | null
  traceId: string
  agentId?: string | null
  /** 0=AgentTurn（对话轮次），1=Compaction（压缩摘要）。 */
  source: number
  provider?: string | null
  apiFormat?: string | null
  modelId: string
  streamed: boolean
  callIndex: number
  /** 脱敏后的请求载荷 JSON 字符串（messages + options）。 */
  requestJson?: string | null
  /** 脱敏后的响应载荷 JSON 字符串（contents + usage）；失败时可能为空。 */
  responseJson?: string | null
  tokenUsage?: TokenUsage | null
  /** 0=Succeeded，1=Failed，2=Cancelled。 */
  status: number
  errorMessage?: string | null
  startedAt: string
  durationMs: number
}

/** 资源可用范围。空数组允许全部 Agent 选用，非空仅允许名单内的 Agent。 */
export interface AgentOwnershipFields {
  agentIds?: string[] | null
  isClassified?: boolean | null
}

export interface McpServerConfig extends AgentOwnershipFields {
  revision?: string
  /** 仅在响应中使用。false 表示只能调整当前可见的范围。 */
  canEditDefinition?: boolean
  tokenHeader?: 'None' | 'Authorization' | 'X-API-Key' | null
  token?: string
  name: string
  url: string
  type: 'Http' | 'SSE'
  protocolVersion?: string | null
}
export interface McpDiagnosticTool {
  name: string
  title: string | null
  description: string | null
  inputSchema: unknown
  outputSchema: unknown | null
}

export interface McpConnectionTestResult {
  success: boolean
  connected: boolean
  latencyMs: number
  serverName: string | null
  serverVersion: string | null
  protocolVersion: string | null
  tools: McpDiagnosticTool[]
  error: string | null
}

export interface McpConfig {
  selectedServerIds?: string[] | null
  enabledServerIds?: string[]
  servers: McpServerConfig[]
}

export interface SkillInstanceConfig extends AgentOwnershipFields {
  skillId: string
  name: string
  enabled: boolean
  /** 旧目录未记录发布进度和版本时按已发布、版本 1 展示。 */
  status?: number
  currentVersion?: string
  /** 仅在响应中使用。false 表示只能调整当前可见的范围。 */
  canEditDefinition?: boolean
  description?: string
  source?: string
  sourceId?: string | null
  packageFileName?: string | null
  packageFormat?: string | null
  objectKey?: string | null
  sha256?: string | null
  resourceCount?: number
  allowedUserIds?: string[]
  allowedGroups?: string[]
  allowedTenantIds?: string[]
  allowedRoles?: string[]
}

export type SkillCatalogItem = SkillInstanceConfig

export interface SkillsConfig {
  selectedSkillIds?: string[] | null
  enabledSkills: string[]
  instances: SkillInstanceConfig[]
}

export type ModelChoice = Pick<LlmProviderProfile, 'id' | 'name' | 'modelId' | 'contextTokens'>

export interface LlmProviderProfile {
  id: string
  name: string
  format: 'OpenAIChatCompletions' | 'OpenAIResponses' | 'AnthropicMessages' | string
  modelId: string
  contextTokens: number
  endpoint: string
  apiKey: string
  temperature: number
  modality: 'Text' | 'Multimodal' | string
}

export interface LlmTestResult {
  success: boolean
  connected: boolean
  statusCode?: number | null
  latencyMs: number
  modelId?: string | null
  error?: string | null
  traceId?: string | null
}

export interface RagInstanceConfig extends AgentOwnershipFields {
  revision?: string
  id: string
  name: string
  enabled: boolean
  type: string
  collectionName: string
  apiEndpoint: string
  apiKeySecretRef?: string
  apiKey?: string
  adapterConfig?: Record<string, string> | null
  allowedUserIds?: string[]
  allowedGroups?: string[]
  allowedTenantIds?: string[]
  allowedRoles?: string[]
}

export interface RagConfig {
  selectedInstanceKeys?: string[] | null
  enabled: boolean
  enabledRagInstanceIds: string[]
  instances: RagInstanceConfig[]
}

export interface RagTestResult {
  success: boolean
  connected: boolean
  statusCode?: number | null
  latencyMs: number
  error?: string | null
  traceId?: string | null
}

/** 内嵌在 Agent 配置里的 RAG 实例，按 Agent 汇总列出。 */
export interface AgentRagInstance {
  /** 服务端提供的选用标识。实例 ID 仅在其来源 Agent 内唯一。 */
  selectionKey: string
  agentId: string
  instance: RagInstanceConfig
  sourceVersion?: string | null
}

export interface AuthSession {
  loginMode?: 'Redirect' | 'Inline'
  actions?: string[]
  mode: 'Basic' | 'JwtBearer'
  authenticated: boolean
  autoLogin?: boolean
  monitorSession?: boolean
  handoff?: boolean
  linked?: boolean
  csrf?: string
}

export interface AgentConfigEntity {
  agentId: string
  name: string
  description: string
  status: number
  currentVersion: string
  config: {
    instructions: string
    mcp: McpConfig
    rag: RagConfig
    skills: SkillsConfig
    openCode?: OpenCodeAgentConfig
  }
}

/** Agent 级 OpenCode 运行时配置；apiKey 在响应中脱敏为空串，保存时留空表示保持不变。 */
export interface OpenCodeAgentConfig {
  model?: OpenCodeModelBinding
  /** 默认模型连接的 Id；切换到该 Agent 时聊天用它作为模型，为空表示未设置。 */
  defaultLlmProfileId?: string | null
}

export interface OpenCodeModelBinding {
  modelId: string
  endpoint: string
  apiKey: string
  format: 'OpenAIChatCompletions' | 'OpenAIResponses' | 'AnthropicMessages'
  temperature: number
  contextTokens: number
}

export interface RuntimeExecutionInfo {
  provider: string
  profileId?: string | null
  profileName?: string | null
  agentName?: string | null
  agentVersion?: string | null
}

export interface StreamEvent {
  turnId?: string
  step?: import('./turns').TurnStep
  contextWindow?: ContextWindowSnapshot | null
  compaction?: ContextSummaryDto
  runtime?: RuntimeExecutionInfo
  queueMilliseconds?: number
  type: string
  content?: string
  agentId?: string
  status?: string
  traceId?: string
  toolName?: string
  toolCallId?: string
  toolArguments?: unknown
  /** approval_requested / approval_resolved 事件字段。 */
  approvalId?: string
  expiresAt?: string | null
  /** 字符串状态名（Approved/Denied/Timeout/Cancelled），仅 approval_resolved 携带。 */
  approvalState?: string
  conversationId?: string
  error?: { title?: string; detail?: string; traceId?: string; code?: string }
  usage?: TokenUsage | null
  modelId?: string | null
}

export interface HealthReportItem {
  key: string
  status: 'Healthy' | 'Degraded' | 'Unhealthy'
  detail?: string
  latencyMs?: number
  data?: Record<string, unknown>
}

export interface HealthReport {
  status: 'Healthy' | 'Degraded' | 'Unhealthy'
  service?: string
  totalDurationMs?: number
  items: HealthReportItem[]
}

export interface RuntimeProfile {
  id: string
  name: string
  provider: string
  turnTimeoutSeconds: number
}
