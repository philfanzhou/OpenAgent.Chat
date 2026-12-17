import { describe, expect, it } from 'vitest'
import { describeResourceOwners, matchesScope } from './agentOwnership'

describe('resource visibility', () => {
  it.each([{}, { agentIds: null }, { agentIds: [] }])('treats no binding as generic', item => {
    expect(matchesScope(item, 'generic')).toBe(true)
    expect(matchesScope(item, 'bound')).toBe(false)
    expect(describeResourceOwners(item, [])).toBe('通用')
  })
  it('keeps one row for a shared resource and matches either owner', () => {
    const item = { agentIds: ['all', 'support'] }
    expect(matchesScope(item, 'all')).toBe(true)
    expect(matchesScope(item, 'agent:all')).toBe(true)
    expect(matchesScope(item, 'agent:support')).toBe(true)
    expect(matchesScope(item, 'agent:unknown')).toBe(false)
    expect(describeResourceOwners(item, [{ agentId: 'support', name: '客服' }])).toBe('all、客服')
  })
})
