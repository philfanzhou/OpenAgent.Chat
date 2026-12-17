import { describe, expect, it } from 'vitest'
import { describeResourceOwners, groupResourcesByAgent, isGenericResource, isUnassignedResource, ownsResource } from './agentOwnership'

const agents = [
  { agentId: 'support', name: '客服', description: '' },
  { agentId: 'analyst', name: '', description: '分析' },
]

describe('agentOwnership', () => {
  it('tells generic, unassigned and owned resources apart', () => {
    expect(isGenericResource({ agentIds: [] })).toBe(true)
    expect(isGenericResource({ agentIds: null })).toBe(false)
    expect(isUnassignedResource({ agentIds: null })).toBe(true)
    expect(isUnassignedResource({ agentIds: [] })).toBe(false)
    expect(ownsResource({ agentIds: ['support', 'analyst'] }, 'analyst')).toBe(true)
    expect(ownsResource({ agentIds: ['support'] }, 'analyst')).toBe(false)
    expect(ownsResource({ agentIds: null }, 'support')).toBe(false)
  })

  it('groups resources into generic, per-agent and unassigned sections', () => {
    const groups = groupResourcesByAgent([
      { id: 'g', agentIds: [] },
      { id: 's', agentIds: ['support'] },
      { id: 'both', agentIds: ['support', 'analyst'] },
      { id: 'u', agentIds: null },
      { id: 'unknown', agentIds: ['deleted-agent'] },
    ], agents)

    expect(groups.map(group => [group.key, group.items.map(item => item.id)])).toEqual([
      ['__generic__', ['g']],
      ['support', ['s', 'both']],
      ['analyst', ['both']],
      ['__unassigned__', ['u']],
    ])
    expect(groups[1]?.title).toBe('客服')
    expect(groups[2]?.title).toBe('analyst')
  })

  it('omits empty sections unless every agent should be listed', () => {
    const items = [{ id: 'g', agentIds: [] }]

    expect(groupResourcesByAgent(items, agents).map(group => group.key)).toEqual(['__generic__'])
    expect(groupResourcesByAgent(items, agents, { includeEmpty: true }).map(group => group.key))
      .toEqual(['__generic__', 'support', 'analyst'])
    // 通用与未归类为空时即使 includeEmpty 也不占位。
    expect(groupResourcesByAgent([{ id: 'u', agentIds: null }], agents, { includeEmpty: true }).map(group => group.key))
      .toEqual(['support', 'analyst', '__unassigned__'])
  })

  it('describes owners by agent name', () => {
    expect(describeResourceOwners({ agentIds: [] }, agents)).toBe('通用')
    expect(describeResourceOwners({ agentIds: null }, agents)).toBe('未归类')
    expect(describeResourceOwners({ agentIds: ['support', 'analyst', 'gone'] }, agents)).toBe('客服、analyst、gone')
  })
})
