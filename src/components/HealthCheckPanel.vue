<script setup lang="ts">
import HealthCheckPanel from '../features/diagnostics/HealthCheckPanel.vue'
import { api } from '../api'
</script>

<template>
  <HealthCheckPanel :get-current-user="api.getCurrentUser" :list-agents="api.listAgents"
    :list-conversations="api.listConversations" />
</template>
