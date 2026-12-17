<script setup lang="ts">
import AgentResourcePicker from '../../shared/AgentResourcePicker.vue'
import type { useSkillSettings } from './useSkillSettings'

const props = defineProps<{ context: ReturnType<typeof useSkillSettings> }>()
const { agents, currentAgentId, showSkillPicker, skillPickerOptions, setSkillAgents } = props.context
</script>
<template>
  <AgentResourcePicker v-model="showSkillPicker" kind="Skill" :agents="agents" :agent-id="currentAgentId"
    :items="skillPickerOptions" :item-key="item => item.skillId" :detail="item => item.description || item.skillId" :save="setSkillAgents" />
</template>
