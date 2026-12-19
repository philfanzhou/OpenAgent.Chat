import type { ToolApprovalDto } from '../contracts/wire'
import { request } from './http'

function approvalsPath(conversationId: string) {
  return `/api/v1/agent/conversations/${encodeURIComponent(conversationId)}/approvals`
}

function approvalPath(conversationId: string, approvalId: string) {
  return `${approvalsPath(conversationId)}/${encodeURIComponent(approvalId)}`
}

export function listApprovals(conversationId: string) {
  return request<ToolApprovalDto[]>(approvalsPath(conversationId))
}

export function getApproval(conversationId: string, approvalId: string) {
  return request<ToolApprovalDto>(approvalPath(conversationId, approvalId), { method: 'GET' })
}

export function decideApproval(conversationId: string, approvalId: string, decision: 'approve' | 'deny') {
  return request<ToolApprovalDto>(`${approvalPath(conversationId, approvalId)}/${decision}`, { method: 'POST' })
}
