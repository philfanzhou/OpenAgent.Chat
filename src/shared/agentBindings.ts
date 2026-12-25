import { ElMessageBox } from 'element-plus'
import type { AgentOwnershipFields } from './contracts/types'
import { isGenericResource } from './agentOwnership'
import { isDialogDismiss } from './dialogDismiss'

/** 从通用切换到指定 Agent，或解除最后一个绑定时，先确认可见范围的变化。 */
export function createAgentBindings<T extends AgentOwnershipFields>(
  currentAgentId: () => string,
  name: (resource: T) => string,
  save: (resource: T, ids: string[]) => Promise<unknown>,
  notifyError: (error: unknown) => void,
  resourceId: (resource: T) => string = name,
) {
  async function confirm(message: string): Promise<boolean> {
    try {
      await ElMessageBox.confirm(message, '调整归属', { type: 'warning' })
      return true
    } catch (error) {
      if (!isDialogDismiss(error)) notifyError(error)
      return false
    }
  }

  async function add(resource: T): Promise<void> {
    const agentId = currentAgentId()
    if (!agentId) {
      notifyError(new Error('请先选择 Agent'))
      return
    }
    if (resource.agentIds?.includes(agentId)) return
    if (isGenericResource(resource)
      && !await confirm(`将「${name(resource)}」绑定到当前 Agent？未绑定的 Agent 将不可见、不可调用。`)) {
      return
    }
    if (currentAgentId() === agentId) await save(resource, [...(resource.agentIds ?? []), agentId])
  }

  async function remove(resource: T): Promise<void> {
    const agentId = currentAgentId()
    if (!agentId || !resource.agentIds?.includes(agentId)) return
    const remaining = resource.agentIds.filter(id => id !== agentId)
    if (remaining.length === 0
      && !await confirm(`解除当前 Agent 与「${name(resource)}」的绑定？若这是最后一个绑定，所有 Agent 都将可以使用它。`)) {
      return
    }
    if (currentAgentId() === agentId) await save(resource, remaining)
  }

  const pending = new Set<string>()
  function once(action: (resource: T) => Promise<void>) {
    return async (resource: T) => {
      const key = resourceId(resource).toLowerCase()
      if (pending.has(key)) return
      pending.add(key)
      try { await action(resource) } finally { pending.delete(key) }
    }
  }
  return { add: once(add), remove: once(remove) }
}
