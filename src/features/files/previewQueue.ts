/** Keep network work bounded even when a Markdown document references many images. */
export function createPreviewQueue(limit = 3) {
  const waiting: Array<() => void> = []
  let active = 0
  return async function schedule<T>(load: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted()
    if (active >= limit) {
      await new Promise<void>((resolve, reject) => {
        const start = () => {
          signal?.removeEventListener('abort', cancel)
          resolve()
        }
        const cancel = () => {
          waiting.splice(waiting.indexOf(start), 1)
          reject(signal?.reason)
        }
        waiting.push(start)
        signal?.addEventListener('abort', cancel, { once: true })
      })
    } else active++
    try {
      signal?.throwIfAborted()
      return await load()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else active--
    }
  }
}

export const schedulePreview = createPreviewQueue()
