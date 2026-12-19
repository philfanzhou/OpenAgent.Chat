<script setup lang="ts">
import { computed } from 'vue'
import { toolArgumentsText, toolPresentation } from './messagePresentation'
import { prettyJsonText } from '../../shared/prettyJson'
import type { ProcessActivity, ToolActivity } from '../../shared/contracts/types'

const props = defineProps<{ activities: ProcessActivity[]; thinking: boolean; streaming: boolean }>()
const summary = computed(() => {
  const activities = props.activities
  const reasoningCount = activities.filter(activity => activity.kind === 'reasoning').length
  const toolCount = activities.length - reasoningCount
  const parts = []
  if (reasoningCount > 1) parts.push(`${reasoningCount} 段思考`)
  if (toolCount) parts.push(`${toolCount} 项操作`)
  return parts.join(' · ')
})

function toolResultText(tool: ToolActivity): string | undefined {
  if (tool.result == null) return undefined
  return prettyJsonText(tool.result)
}

function toolStatusText(tool: ToolActivity, streaming: boolean): string {
  if (tool.result != null) return '已完成'
  return streaming ? '运行中' : '已调用'
}
</script>

<template>
  <details v-if="activities.length" class="reasoning" :open="thinking || undefined">
    <summary>
      {{ thinking ? '正在思考' : '思考过程' }}<small v-if="summary">{{ summary }}</small><span>›</span>
    </summary>
    <div class="process-bundle-body">
      <template
        v-for="(activity, activityIndex) in activities"
        :key="activity.kind === 'tool' ? activity.tool.callId || `${activity.tool.name}-${activityIndex}` : `reasoning-${activityIndex}`"
      >
        <pre v-if="activity.kind === 'reasoning'" class="process-reasoning">{{ activity.content }}</pre>
        <details v-else
          class="process-step"
          :class="{ running: activity.tool.result == null && streaming }"
        >
          <summary class="process-step-head">
            <span class="process-step-index">{{ activityIndex + 1 }}</span>
            <span class="process-step-copy">
              <strong>{{ toolPresentation(activity.tool.name).displayName }}</strong>
              <small>{{ toolPresentation(activity.tool.name).kind }}</small>
            </span>
            <span class="process-step-status" :class="{ done: activity.tool.result != null, running: streaming && activity.tool.result == null }">
              {{ toolStatusText(activity.tool, streaming) }}
            </span>
            <span class="process-step-chevron">›</span>
          </summary>
          <div class="process-step-body">
            <div class="process-tool-body">
              <div v-if="toolArgumentsText(activity.tool)" class="tool-section"><span>输入</span><pre class="tool-args">{{ toolArgumentsText(activity.tool) }}</pre></div>
              <div v-if="toolResultText(activity.tool)" class="tool-section"><span>输出</span><pre class="tool-result">{{ toolResultText(activity.tool) }}</pre></div>
              <div v-else class="tool-waiting"><span class="status-spinner" />{{ streaming ? '等待工具返回结果…' : '本次调用未返回可展示结果' }}</div>
            </div>
          </div>
        </details>
      </template>
    </div>
  </details>
</template>
