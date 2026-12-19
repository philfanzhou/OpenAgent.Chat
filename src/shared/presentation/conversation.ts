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
