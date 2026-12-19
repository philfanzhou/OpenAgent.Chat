import { describe, expect, it, vi } from 'vitest'
import { beijingDay, compareGroupLabels, groupConversationsByDay } from './features/conversations/conversationGroups'
import type { ConversationRecord } from './shared/contracts/types'

function record(id: string, updatedAt: string): ConversationRecord {
  return {
    conversationId: id,
    tenantId: 'tenant-1',
    userId: 'user-1',
    agentId: 'agent-1',
    type: 0,
    status: 'Completed',
    version: 1,
    isDeletedByUser: false,
    createdAt: updatedAt,
    updatedAt,
    lastMessageAt: updatedAt,
    messageCount: 1,
    messages: [],
  } as ConversationRecord
}

// 固定"现在"：北京时间 2026-11-20 09:30（UTC 01:30）。
const NOW = new Date('2026-11-20T09:30:00+08:00')

describe('groupConversationsByDay', () => {
  it('keeps last-night conversations (under 24h old) out of 今天', () => {
    const lateNight = record('late', '2026-11-19T23:59:00+08:00')
    const thisMorning = record('morning', '2026-11-20T08:00:00+08:00')
    expect(groupConversationsByDay([thisMorning, lateNight], NOW)).toEqual([
      { label: '今天', items: [thisMorning] },
      { label: '昨天', items: [lateNight] },
    ])
  })

  it('labels two calendar days ago as 30天内 (30 calendar days back, boundary included)', () => {
    const older = record('older', '2026-11-18T10:00:00+08:00')
    const boundary = record('edge-in', '2026-10-21T00:30:00+08:00') // 恰好 30 天前 → 仍算 30 天内
    expect(groupConversationsByDay([older, boundary], NOW)).toEqual([{ label: '30天内', items: [older, boundary] }])
  })

  it('splits conversations older than 30 days into YYYY-MM groups, newest month first', () => {
    const oct = record('oct', '2026-10-15T10:00:00+08:00')
    const sep = record('sep', '2026-09-01T10:00:00+08:00')
    const boundary = record('edge', '2026-10-20T23:30:00+08:00') // 北京时间 30 天边界之外（10-21 起算 30 天内）
    expect(groupConversationsByDay([sep, oct, boundary], NOW)).toEqual([
      { label: '2026-10', items: [oct, boundary] },
      { label: '2026-09', items: [sep] },
    ])
  })

  it('orders groups 置顶 → 今天 → 昨天 → 30天内 → months regardless of input order', () => {
    const pinned = { ...record('pin', '2026-05-01T10:00:00+08:00'), pinned: true } as ConversationRecord
    const list = [
      record('sep', '2026-09-02T10:00:00+08:00'),
      record('within', '2026-11-10T10:00:00+08:00'),
      record('y', '2026-11-19T12:00:00+08:00'),
      record('oct', '2026-10-02T10:00:00+08:00'),
      record('today', '2026-11-20T08:00:00+08:00'),
      pinned,
    ]
    expect(groupConversationsByDay(list, NOW).map(group => group.label)).toEqual(['置顶', '今天', '昨天', '30天内', '2026-10', '2026-09'])
    expect(compareGroupLabels('2026-10', '2026-09')).toBeLessThan(0)
  })

  it('compares identical month labels as equal', () => {
    expect(compareGroupLabels('2026-10', '2026-10')).toBe(0)
  })

  it('keeps Beijing day boundaries when the browser leaves daylight saving time', () => {
    vi.stubEnv('TZ', 'America/New_York')
    try {
      const now = new Date('2026-11-02T00:30:00+08:00')
      const yesterday = record('y', '2026-11-01T12:00:00+08:00')
      const boundary = record('in', '2026-10-03T00:00:00+08:00')
      const older = record('out', '2026-10-02T23:59:59+08:00')
      expect(groupConversationsByDay([yesterday, boundary, older], now)).toEqual([
        { label: '昨天', items: [yesterday] },
        { label: '30天内', items: [boundary] },
        { label: '2026-10', items: [older] },
      ])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('groups invalid dates into 未知时间 (last)', () => {
    const broken = record('broken', 'not-a-date')
    expect(groupConversationsByDay([broken], NOW)).toEqual([{ label: '未知时间', items: [broken] }])
    expect(compareGroupLabels('未知时间', '2026-01')).toBeGreaterThan(0)
  })

  it('divides days by Beijing time, independent of the browser time zone', () => {
    // 2026-11-19T16:30Z = 北京时间 11-20 00:30 → 今天；在 UTC/美洲浏览器上本地日期仍是 11-19。
    expect(beijingDay('2026-11-19T16:30:00Z')).toBe('2026-11-20')
    expect(beijingDay('2026-11-19T15:59:59Z')).toBe('2026-11-19')
    const justAfterMidnight = record('bj', '2026-11-19T16:30:00Z')
    expect(groupConversationsByDay([justAfterMidnight], NOW)).toEqual([{ label: '今天', items: [justAfterMidnight] }])
    // 月分组也按北京时间：2026-10-31T16:30Z 已是北京时间 11-01 → 不属于 2026-10。
    expect(beijingDay('2026-10-31T16:30:00Z')).toBe('2026-11-01')
  })
})
