<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { extractImageRefs, isSelfContainedImageRef } from '../shared/presentation/markdownImages'
import { createImageResolver } from '../features/files/markdownAssets'
import type { MessageFile } from '../shared/contracts/types'
import MarkdownContent from '../shared/presentation/MarkdownContent.vue'

const props = defineProps<{
  content: string
  streaming?: boolean
  conversationId?: string
  selfObjectKey?: string
  files: MessageFile[]
  signal: AbortSignal
}>()
const host = ref<HTMLElement>()
const visible = ref(false)
const urls = ref(new Map<string, string>())
let observer: IntersectionObserver | undefined

onMounted(() => {
  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      visible.value = true
      observer?.disconnect()
    }
  }, { rootMargin: '200px' })
  observer.observe(host.value!)
})
onBeforeUnmount(() => observer?.disconnect())

watch(() => [visible.value, props.content, props.files, props.signal, props.streaming] as const,
  ([ready, content, files, signal, streaming], _, cleanup) => {
    if (!ready || streaming || !props.conversationId || signal.aborted) return
    const refs = extractImageRefs(content).filter(src => !isSelfContainedImageRef(src))
    if (!refs.length) return
    let stale = false
    cleanup(() => { stale = true })
    const resolver = createImageResolver({
      conversationId: props.conversationId, siblingFiles: files, selfObjectKey: props.selfObjectKey, signal,
    })
    for (const src of refs) {
      void resolver.resolve(src).then(url => {
        if (url && !stale && !signal.aborted) urls.value.set(src, url)
      }).catch(() => { /* The attachment remains available for download. */ })
    }
  })
function lookup(src: string) {
  if (isSelfContainedImageRef(src)) return undefined
  return urls.value.get(src) ?? 'data:,'
}
</script>

<template>
  <div ref="host"><MarkdownContent :content="content" :streaming="streaming" :resolve-image="lookup" /></div>
</template>
