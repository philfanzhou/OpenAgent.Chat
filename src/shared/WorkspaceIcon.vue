<script setup lang="ts">
const paths = {
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
  roles: 'M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5ZM8.5 11.5l2.5 2.5 4.5-5',
  connection: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  chip: 'M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM9 9h6v6H9ZM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3',
  runtime: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM7 9l3 3-3 3m6 0h4',
  plug: 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0ZM12 18v3',
  skill: 'm10 3 2.5 6.5L19 12l-6.5 2.5L10 21l-2.5-6.5L1 12l6.5-2.5ZM19 2v5m-2.5-2.5h5',
  alert: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 7v6m0 4v-.2',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2',
  down: 'm6 9 6 6 6-6',
  agent: 'M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM12 3v4M8 12v2m8-2v2',
  data: 'M4 6a8 3 0 1 0 16 0a8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
  model: 'm12 2 10 5-10 5L2 7ZM2 12l10 5 10-5M2 17l10 5 10-5',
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
