import { ref, shallowRef, watch, type WatchSource } from 'vue'

// 连接测试只对应发起时的草稿。切换配置、修改字段或重新测试后，忽略旧请求的结果和错误。
export function useConnectionTest<T>(draft: WatchSource, notifyError: (error: unknown) => void) {
  const result = shallowRef<T | null>(null)
  const testing = ref(false)
  let sequence = 0

  function reset() {
    sequence++
    testing.value = false
    result.value = null
  }
  watch(draft, reset, { deep: true, flush: 'sync' })

  async function run(test: () => Promise<T>) {
    const request = ++sequence
    testing.value = true
    result.value = null
    try {
      const response = await test()
      if (request === sequence) result.value = response
    } catch (error) {
      if (request === sequence) notifyError(error)
    } finally {
      if (request === sequence) testing.value = false
    }
  }

  return { testing, result, run, reset }
}
