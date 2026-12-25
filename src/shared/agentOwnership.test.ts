import { describe, expect, it } from 'vitest'
import { describeResourceOwners, isGenericResource, ownsResource } from './agentOwnership'

describe('resource visibility', () => {
  it.each([{}, { agentIds: null }, { agentIds: [] }])('treats no binding as generic', item => {
    expect(isGenericResource(item)).toBe(true)
    expect(ownsResource(item, 'other')).toBe(false)
    expect(describeResourceOwners(item, [])).toBe('全部 Agent')
  })
  it('keeps one row for a shared resource and matches either owner', () => {
    const item = { agentIds: ['all', 'support'] }
    expect(isGenericResource(item)).toBe(false)
    expect(ownsResource(item, 'all')).toBe(true)
    expect(ownsResource(item, 'support')).toBe(true)
    expect(ownsResource(item, 'unknown')).toBe(false)
    expect(describeResourceOwners(item, [{ agentId: 'support', name: '客服' }])).toBe('all、客服')
  })
})
