import { expect, it } from 'vitest'
import { around, extend, locateRow } from './messageWindow'

it('opens a small window at the tail or around a distant result', () => {
  expect(around(0)).toEqual({ start: 0, end: 0 })
  expect(around(10)).toEqual({ start: 0, end: 10 })
  expect(around(600)).toEqual({ start: 560, end: 600 })
  expect(around(600, 100)).toEqual({ start: 92, end: 132 })
  expect(around(600, 0)).toEqual({ start: 0, end: 40 })
})

it('keeps the previous edge visible while paging in both directions', () => {
  let range = around(603)
  for (const direction of [-1, 1] as const) {
    for (let i = 0; i < 20; i++) {
      const edge = direction < 0 ? range.start : range.end - 1
      range = extend(range, 603, direction)
      expect(range.start).toBeLessThanOrEqual(edge)
      expect(range.end).toBeGreaterThan(edge)
      expect(range.end - range.start).toBeLessThanOrEqual(80)
    }
    expect(direction < 0 ? range.start : range.end).toBe(direction < 0 ? 0 : 603)
  }
})

it('locates branch answers and tool messages inside a merged assistant row', () => {
  const rows = [{ messageId: 'call', timelineKind: 'message' as const, role: 'assistant', sequence: 3, branchAnchorId: 'answer' }]
  const messages = [{ messageId: 'tool', sequence: 2, role: 'tool' }]
  expect(locateRow(rows, messages, 'answer')).toBe(0)
  expect(locateRow(rows, messages, 'tool')).toBe(0)
  expect(locateRow(rows, messages, 'missing')).toBe(-1)
})
