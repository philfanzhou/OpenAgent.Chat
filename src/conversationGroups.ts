import type { ConversationRecord } from './types'

export type ConversationGroupLabel = '置顶' | '今天' | '昨天' | '30天内' | '未知时间' | string // 其余为 YYYY-MM

export interface ConversationGroup {
  label: ConversationGroupLabel
  items: ConversationRecord[]
}

/** 侧边栏按北京时间划分日历日/月，与浏览器所在时区无关。 */
export const SIDEBAR_TIME_ZONE = 'Asia/Shanghai'

const beijingDayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: SIDEBAR_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

/** 北京时间的 YYYY-MM-DD；非法日期返回 null。 */
export function beijingDay(value: Date | string | number): string | null {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return beijingDayFormat.format(date)
}

function resolveDate(item: ConversationRecord): Date | null {
  const date = new Date(item.updatedAt || item.lastMessageAt || item.createdAt)
  return Number.isNaN(date.getTime()) ? null : date
}

/** 固定顺序：置顶 → 今天 → 昨天 → 30天内 → 月份（新的在前）→ 未知时间。 */
function rank(label: ConversationGroupLabel): number {
  switch (label) {
    case '置顶': return 0
    case '今天': return 1
    case '昨天': return 2
    case '30天内': return 3
    case '未知时间': return 6
    default: return 4
  }
}

export function compareGroupLabels(a: ConversationGroupLabel, b: ConversationGroupLabel): number {
  const ra = rank(a)
  const rb = rank(b)
  if (ra !== rb) return ra - rb
  if (ra === 4) return a < b ? 1 : -1 // YYYY-MM 字典序倒排 = 新月份在前
  return 0
}

/**
 * 按北京时间分组：今天 / 昨天 / 30天内 / 更早的按月（YYYY-MM，如 2026-10）。
 * - "今天/昨天"按北京时间的日历日，而不是"距满 24 小时"，也不受浏览器时区影响；
 * - "30天内"= 北京时间今天往前 30 个日历日之内（不含今天、昨天）；
 * - 组间顺序固定，组内保持传入顺序（列表已按最近更新排序）。
 */
export function groupConversationsByDay(items: ConversationRecord[], now = new Date()): ConversationGroup[] {
  const nowKey = beijingDay(now) ?? '1970-01-01'
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const yesterdayKey = beijingDay(yesterday) ?? nowKey
  const cutoff = new Date(now)
  cutoff.setDate(now.getDate() - 30)
  const cutoffKey = beijingDay(cutoff) ?? nowKey

  const groups = new Map<ConversationGroupLabel, ConversationRecord[]>()
  for (const item of items) {
    let label: ConversationGroupLabel
    if ((item as ConversationRecord & { pinned?: boolean }).pinned) {
      label = '置顶'
    } else {
      const key = resolveDate(item) === null ? null : beijingDay(resolveDate(item)!)
      if (key === null) label = '未知时间'
      else if (key === nowKey) label = '今天'
      else if (key === yesterdayKey) label = '昨天'
      else if (key >= cutoffKey) label = '30天内'
      else label = key.slice(0, 7)
    }
    const bucket = groups.get(label)
    if (bucket) bucket.push(item)
    else groups.set(label, [item])
  }
  return Array.from(groups, ([label, groupItems]) => ({ label, items: groupItems }))
    .sort((a, b) => compareGroupLabels(a.label, b.label))
}
