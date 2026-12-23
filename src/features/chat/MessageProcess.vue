<script setup lang="ts">
import { computed } from 'vue'
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import { toolArgumentsText, toolPresentation } from './messagePresentation'
import { prettyJsonText } from '../../shared/prettyJson'
import type { ProcessActivity } from '../../shared/contracts/types'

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
</script>

<template>
  <details v-if="activities.length" class="reasoning" :open="thinking || undefined">
    <summary class="process-heading">
      <WorkspaceIcon name="pulse" class="pulse" />
      <strong>{{ thinking ? '正在思考' : '思考过程' }}</strong>
      <small v-if="summary">{{ summary }}</small>
      <WorkspaceIcon name="down" class="chevron" />
    </summary>
    <ol>
      <li v-for="(activity, index) in activities"
        :key="activity.kind === 'tool' ? activity.tool.callId || `tool-${index}` : `reasoning-${index}`">
        <p v-if="activity.kind === 'reasoning'">{{ activity.content }}</p>
        <details v-else class="tool">
          <summary>
            <span class="marker" :class="{ returned: activity.tool.result != null }">
              <WorkspaceIcon v-if="activity.tool.result != null" name="steps" />
              <span v-else-if="streaming" class="status-spinner" />
              <WorkspaceIcon v-else name="runtime" />
            </span>
            <strong :title="activity.tool.name">{{ toolPresentation(activity.tool.name).displayName }}</strong>
            <small>{{ toolPresentation(activity.tool.name).kind }}</small>
            <small>{{ activity.tool.result != null ? '已返回' : streaming ? '运行中' : '已调用' }}</small>
            <WorkspaceIcon name="down" class="chevron" />
          </summary>
          <div class="payload">
            <div v-if="activity.tool.arguments != null && activity.tool.arguments !== ''">
              <small>输入</small><pre>{{ toolArgumentsText(activity.tool) }}</pre>
            </div>
            <div>
              <small>输出</small>
              <pre v-if="activity.tool.result">{{ prettyJsonText(activity.tool.result) }}</pre>
              <span v-else-if="activity.tool.result == null && streaming">等待工具返回结果…</span>
              <span v-else>本次调用未返回可展示结果</span>
            </div>
          </div>
        </details>
      </li>
    </ol>
  </details>
</template>

<style scoped>
.reasoning {
  width: 100%; margin: 0 0 10px; color: var(--text-muted); font-size: 13px;
  line-height: 1.6; overflow-wrap: anywhere;
}
summary {
  display: flex; align-items: center; gap: 8px; width: fit-content; max-width: 100%;
  min-height: 26px; cursor: pointer; list-style: none; border-radius: var(--r-xs);
}
summary::-webkit-details-marker { display: none; }
summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
summary:hover strong { color: var(--text); }
strong { color: var(--text-secondary); font-weight: 550; }
small { font-size: 12px; }
.pulse { flex: none; color: var(--accent-hover); }
.process-heading strong { flex: none; }
.chevron { flex: none; width: 14px; height: 14px; transform: rotate(-90deg); }
details[open] > summary .chevron { transform: none; }

ol { margin: 6px 0 4px; padding: 0; list-style: none; }
li { position: relative; padding-left: 26px; }
li + li { margin-top: 6px; }
li:not(:last-child)::before {
  content: ''; position: absolute; left: 8px; top: 22px; bottom: -10px;
  border-left: 1px solid var(--border-strong);
}
p { margin: 0; padding: 2px 0; white-space: pre-wrap; }
p::before {
  content: ''; position: absolute; left: 5px; margin-top: 7px;
  width: 6px; height: 6px; border-radius: 50%; background: var(--border-strong);
}
.marker {
  position: absolute; left: 0; top: 5px; display: grid; place-items: center; width: 16px; height: 16px;
  border-radius: 50%; color: var(--text-muted);
}
.returned { background: var(--accent-soft); color: var(--accent-hover); }
.returned svg { width: 12px; height: 12px; stroke-width: 2.5; }
.tool summary { padding-right: 4px; }
.tool summary:hover { background: var(--bg-subtle); }
.tool strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tool[open] strong { white-space: normal; }
.tool small { flex: none; }
.tool small + small::before { content: '·'; margin-right: 8px; color: var(--text-faint); }
.payload {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr));
  gap: 1px; margin: 6px 0 4px; border: 1px solid var(--border);
  border-radius: var(--r-sm); background: var(--border); overflow: hidden;
}
.payload > div { min-width: 0; padding: 9px 12px; background: var(--bg-subtle); }
.payload small { display: block; margin-bottom: 4px; font-weight: 550; }
pre {
  margin: 0; color: var(--text-secondary); font: 12px/1.6 var(--font-mono); white-space: pre-wrap;
  overflow-wrap: anywhere; max-height: 20rem; overflow: auto;
}
</style>
