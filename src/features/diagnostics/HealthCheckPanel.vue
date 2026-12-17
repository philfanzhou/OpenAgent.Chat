<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { fetchHealthReport } from './api'
import type { CurrentUserContext } from '../../shared/contracts/types'
import { loadHealthCheckCache, mergeChecksWithSeed, saveHealthCheckCache, type CheckGroup, type CheckItem, type CheckStatus } from './healthCheckCache'
import { errorMessage } from '../../shared/errorMessage'

const props = defineProps<{
  getCurrentUser: () => Promise<CurrentUserContext>
  listAgents: () => Promise<unknown[]>
  listConversations: () => Promise<unknown[]>
}>()

const running = ref(false)
const checks = ref<CheckItem[]>([])
const expanded = ref<Record<string, boolean>>({})
const ranAt = ref('')

/** 种子检查项在未执行检测时展示的固定文案。 */
const PENDING_CHECK_DETAIL = '待检测'

const groupMeta: Record<CheckGroup, { label: string; eyebrow: string }> = {
  services: { label: '服务连接', eyebrow: 'SERVICES' },
  infrastructure: { label: '基础设施', eyebrow: 'INFRASTRUCTURE' },
  data: { label: '数据与能力', eyebrow: 'DATA & CAPABILITIES' },
}
const groupOrder: CheckGroup[] = ['services', 'data']

const overall = computed(() => {
  const done = checks.value.filter(item => item.status === 'ok' || item.status === 'warn' || item.status === 'error')
  if (!done.length) return { status: 'idle' as CheckStatus, label: '待检测' }
  if (done.some(item => item.status === 'error')) return { status: 'error', label: '存在异常' }
  if (done.some(item => item.status === 'warn')) return { status: 'warn', label: '部分降级' }
  return { status: 'ok', label: '平台健康' }
})

const summary = computed(() => {
  const count = (status: CheckStatus) => checks.value.filter(item => item.status === status).length
  return `${count('ok')} 项正常 · ${count('warn')} 项降级 · ${count('error')} 项异常`
})

function formatRunAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

const runAtLabel = computed(() => {
  if (!ranAt.value) return ''
  const elapsedMs = Date.now() - new Date(ranAt.value).getTime()
  if (Number.isNaN(elapsedMs) || elapsedMs < 0) return formatRunAt(ranAt.value)
  const minutes = Math.floor(elapsedMs / 60000)
  if (minutes < 1) return `刚刚（${formatRunAt(ranAt.value)}）`
  if (minutes < 60) return `${minutes} 分钟前（${formatRunAt(ranAt.value)}）`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前（${formatRunAt(ranAt.value)}）`
  return `${Math.floor(hours / 24)} 天前（${formatRunAt(ranAt.value)}）`
})

/** 构造一个待检测状态的种子检查项。 */
function pendingItem(key: string, group: CheckGroup, name: string): CheckItem {
  return { key, group, name, detail: PENDING_CHECK_DETAIL, status: 'idle' }
}

function seeded(): CheckItem[] {
  return [
    pendingItem('router', 'services', 'Router 服务'),
    pendingItem('identity', 'services', '认证身份'),
    pendingItem('catalog', 'data', 'Agent 目录'),
    pendingItem('conversations', 'data', '会话存储'),
  ]
}

function index(key: string): number {
  return checks.value.findIndex(item => item.key === key)
}

function patch(key: string, item: Partial<CheckItem>): void {
  const at = index(key)
  if (at >= 0) checks.value[at] = { ...checks.value[at], ...item }
}

function mapStatus(status?: string): CheckStatus {
  if (status === 'Healthy') return 'ok'
  if (status === 'Degraded') return 'warn'
  return 'error'
}

function toggle(key: string): void {
  expanded.value[key] = !expanded.value[key]
}

async function probeRouter(): Promise<void> {
  try {
    const report = await fetchHealthReport()
    const entry = report.items.find(item => item.key === 'router-ready')
    patch('router', {
      status: mapStatus(report.status),
      detail: entry?.detail || report.status,
      latencyMs: entry?.latencyMs,
      data: entry?.data,
    })
  } catch (error) {
    patch('router', { status: 'error', detail: errorMessage(error, 'Router 不可达') })
  }
}

async function probeGateway(): Promise<void> {
  const attempts: Array<{ key: string; fn: () => Promise<string> }> = [
    {
      key: 'identity',
      fn: async () => {
        const user = await props.getCurrentUser()
        return `${user.userId} · ${user.tenantId || '无租户'} · ${user.isAuthenticated ? '已认证' : '未认证'}`
      },
    },
    { key: 'catalog', fn: async () => `${(await props.listAgents()).length} 个可见 Agent` },
    { key: 'conversations', fn: async () => `${(await props.listConversations()).length} 个会话` },
  ]
  await Promise.all(attempts.map(async attempt => {
    const startedAt = performance.now()
    try {
      const detail = await attempt.fn()
      patch(attempt.key, { status: 'ok', detail, latencyMs: Math.round(performance.now() - startedAt) })
    } catch (error) {
      patch(attempt.key, { status: 'error', detail: errorMessage(error, '请求失败'), latencyMs: Math.round(performance.now() - startedAt) })
    }
  }))
}

async function run(): Promise<void> {
  running.value = true
  checks.value = seeded().map(item => ({ ...item, status: 'running' }))
  try {
    await Promise.all([probeGateway(), probeRouter()])
  } finally {
    running.value = false
    ranAt.value = new Date().toISOString()
    saveHealthCheckCache(sessionStorage, { ranAt: ranAt.value, checks: checks.value })
  }
}

onMounted(() => {
  const cache = loadHealthCheckCache(sessionStorage)
  if (cache) {
    checks.value = mergeChecksWithSeed(seeded(), cache.checks)
    ranAt.value = cache.ranAt
    return
  }
  void run()
})
</script>

<template>
  <div class="health-check">
    <div class="section-heading">
      <div><span class="eyebrow">SYSTEM CHECK</span><h3>健康检查</h3><p>通过 Chat 服务端 检测 Router、当前身份和工作台数据。</p></div>
      <el-button type="primary" :loading="running" @click="run">运行全部</el-button>
    </div>

    <div class="health-banner" :class="overall.status">
      <span class="health-banner-dot" />
      <div><strong>{{ overall.label }}</strong><small>{{ running ? '正在运行检测…' : summary }}{{ ranAt ? ` · 上次运行 ${runAtLabel}` : '' }}</small></div>
    </div>

    <section v-for="group in groupOrder" :key="group" class="health-group">
      <div class="health-group-heading"><span class="eyebrow">{{ groupMeta[group].eyebrow }}</span><h4>{{ groupMeta[group].label }}</h4></div>
      <div class="diagnostic-grid">
        <article v-for="item in checks.filter(item => item.group === group)" :key="item.key" :class="['diagnostic-card', item.status]">
          <div><span class="diagnostic-dot" /><strong>{{ item.name }}</strong><small v-if="item.latencyMs !== undefined">{{ item.latencyMs }} ms</small></div>
          <p>{{ item.detail }}</p>
          <button v-if="item.data && Object.keys(item.data).length" class="health-detail-toggle" @click="toggle(item.key)">
            {{ expanded[item.key] ? '收起' : '明细' }}
          </button>
          <pre v-if="expanded[item.key] && item.data" class="health-detail">{{ JSON.stringify(item.data, null, 2) }}</pre>
        </article>
      </div>
    </section>
  </div>
</template>
