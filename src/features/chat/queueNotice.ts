import { ApiError } from '../../shared/api/http'

export const QUEUED_PLACEHOLDER = '正在排队，请稍候…'

export function queueNoticeFor(code?: string | null) {
  switch (code) {
    case 'RuntimeQueueFull':
      return { code, title: '排队已满', detail: '当前使用人数较多，排队已满，请稍后重试。' }
    case 'RuntimeQueueTimeout':
      return { code, title: '排队等待超时', detail: '当前排队的请求较多，这次没有轮到执行，请稍后重试。' }
  }
}

export function httpQueueNotice(error: unknown) {
  if (!(error instanceof ApiError)) return
  if ((error.status === 429 && error.code === 'RuntimeQueueFull')
    || (error.status === 503 && error.code === 'RuntimeQueueTimeout')) return queueNoticeFor(error.code)
}
