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
    if (isGenericResource(resource)
      && !await confirm(`将「${name(resource)}」绑定到当前 Agent？未绑定的 Agent 将不可见、不可调用。可在资源明细中继续添加其他 Agent。`)) {
      return
    }
    await save(resource, [...(resource.agentIds ?? []), agentId])
  }

  async function remove(resource: T): Promise<void> {
    const remaining = (resource.agentIds ?? []).filter(agentId => agentId !== currentAgentId())
    if (remaining.length === 0
      && !await confirm(`「${name(resource)}」当前只绑定了一个 Agent，解除最后一个绑定后，所有 Agent 都可使用它。`)) {
      return
    }
    await save(resource, remaining)
  }

  return { add, remove }
}
