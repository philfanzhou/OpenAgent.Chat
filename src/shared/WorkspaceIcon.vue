<script setup lang="ts">
const paths = {
  leftPanel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM9 4v16',
  rightPanel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM15 4v16',
  quote: 'M5 17h4V9H3v5h3l-1 3Zm10 0h4V9h-6v5h3l-1 3Z',
  fork: 'M6 4v11a4 4 0 0 0 4 4h9m-4-4 4 4-4 4M6 7h13m-4-4 4 4-4 4',
  edit: 'M4 16 16 4l4 4L8 20H4ZM13 7l4 4',
  retry: 'M4 11a8 8 0 1 1 2 7M4 5v6h6',
  steps: 'm3 12 5 5L21 4',
  star: 'm12 3 3 6 6 1-4.5 4.5L18 21l-6-3-6 3 1.5-6.5L3 10l6-1Z',
  archive: 'M3 4h18v4H3Zm2 4v12h14V8m-9 4h4',
  chat: 'M4 4h16v13H9l-5 4Z',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  more: 'M5 12h.5m6.5 0h.5m6.5 0h.5',
  pulse: 'M2 12h5l3-9 4 18 3-9h5',
  file: 'M5 3h9l5 5v13H5Zm9 0v6h5M9 13h6m-6 4h4',
  select: 'M20 12v8H4V4h11M9 11l3 3 9-10',
}
defineProps<{ name: keyof typeof paths }>()
</script>
<template>
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-linejoin="round" stroke-linecap="round" :stroke-width="name === 'more' ? 3 : 1.75">
    <path :d="paths[name]" />
  </svg>
</template>
