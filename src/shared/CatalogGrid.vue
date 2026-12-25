<script setup lang="ts">
import { ElSkeleton, ElSkeletonItem } from 'element-plus'

defineProps<{ kind: string; loading: boolean }>()
</script>

<template>
  <div class="catalog-grid" :class="kind.toLowerCase() + '-overview'" :aria-busy="loading">
    <div class="catalog-row catalog-head"><slot name="columns" /></div>
    <el-skeleton v-if="loading" animated :count="4" role="status" :aria-label="'正在加载 ' + kind">
      <template #template>
        <div class="catalog-row skeleton-row" aria-hidden="true">
          <el-skeleton-item v-for="column in 6" :key="column" variant="text" />
        </div>
      </template>
    </el-skeleton>
    <slot v-else />
  </div>
</template>

<style scoped>
.skeleton-row { min-height: 56px; }
.skeleton-row > * { width: 72%; height: 12px; }
.skeleton-row > :nth-child(2) { width: 90%; }
.skeleton-row > :last-child { justify-self: end; }
@media (prefers-reduced-motion: reduce) {
  .skeleton-row > * { animation: none; }
}
</style>
