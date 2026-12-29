import type {
  ContextSummaryDto, ConversationMessageDto, ConversationRecordDto, PlanSnapshot, ToolApprovalDto,
} from '../contracts/wire'

export interface ConversationRecord extends ConversationRecordDto {
  connectionUnverified?: boolean
  messages?: ConversationMessage[]
  contextSummaries?: ContextSummary[]
  /** UI-only 工具审批状态：由组件自行拉取 + 流事件维护（不挂在会话详情 wire 契约上）。 */
  approvals?: ToolApprovalDto[]
}

export interface ContextSummary extends ContextSummaryDto {
  compactedMessages?: ConversationMessage[]
}

export interface ConversationMessage extends ConversationMessageDto {
  /** Last persisted assistant row represented by a collapsed sequence of tool calls. */
  branchAnchorId?: string
  /** UI-only admission progress; never persisted as assistant content. */
  executionStatus?: 'queued' | 'started'
  /** UI-only 任务计划快照：从 update_plan 工具结果 / plan_updated 事件投影。 */
  plan?: PlanSnapshot
  reasoning?: string
  toolActivities?: ToolActivity[]
  /** UI-only ordered execution trace assembled from reasoning and tool messages. */
  processActivities?: ProcessActivity[]
  files?: MessageFile[]
  /** 执行失败的独立展示，不写入会话历史。 */
  error?: { title?: string; detail?: string; traceId?: string; code?: string }
}

export interface ToolActivity {
  name: string
  callId?: string
  result?: string
  /** 工具调用参数（流式下发或从历史 metadata.toolArguments 解析）。 */
  arguments?: unknown
}

export type ProcessActivity =
  | { kind: 'reasoning'; content: string }
  | { kind: 'tool'; tool: ToolActivity }

/** 附件的 UI 投影：wire 形态为 MessageFileMetadata，预览字段由前端运行时补充。 */
export interface MessageFile {
  fileId?: string
  fileName: string
  mediaType: string
  length: number
  /** 对象存储键，用于 markdown 预览时相对解析同批 S3 图片。 */
  objectKey?: string
  previewUrl?: string
  previewText?: string
}

/** 历史消息可能只有文件 ID，本地预览不一定存在。 */
export function inputFileIds(input: ConversationMessage): string[] {
  const ids = new Set<string>()
  for (const file of input.metadata?.files ?? []) if (file.fileId) ids.add(file.fileId)
  for (const id of input.fileIds ?? []) if (id) ids.add(id)
  if (!ids.size) {
    for (const file of input.files ?? []) if (file.fileId) ids.add(file.fileId)
  }
  return [...ids]
}

/** 同一序号的纯附件消息可能拥有相同的默认文字。 */
export function sameUserInput(left: ConversationMessage, right: ConversationMessage): boolean {
  const a = left.metadata?.extensions?.turnId
  const b = right.metadata?.extensions?.turnId
  if (left.content !== right.content || (a && b && a !== b)) return false
  const ids = inputFileIds(left)
  const other = new Set(inputFileIds(right))
  return ids.length === other.size && ids.every(id => other.has(id))
}
