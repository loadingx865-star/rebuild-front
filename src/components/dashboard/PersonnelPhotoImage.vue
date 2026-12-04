<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import {
  fetchPersonnelPhotoBlob,
  isPersonnelPhotoUrl,
  isSafeStaticPhotoUrl,
} from '@/api/personnelPhotos'

defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    src?: string | null
    alt?: string
    draggable?: boolean
    fallbackSrc?: string | null
    fallbackText?: string
    fallbackClass?: string
    /**
     * 0929（线体看板-HMI）：「未打卡」场景需要**空照片框**而不是头像占位字母。
     * 默认 false = 保持既有行为（无图时显示 fallbackText），因此对共用方
     * （板测看板、人员资质看板）零影响。
     */
    emptyWhenMissing?: boolean
  }>(),
  {
    src: '',
    alt: '',
    draggable: false,
    fallbackSrc: '',
    fallbackText: '',
    fallbackClass: '',
    emptyWhenMissing: false,
  },
)

const emit = defineEmits<{
  load: [event: Event]
  error: [event: Event]
}>()

const renderedSrc = ref('')
let objectUrl: string | null = null
let requestController: AbortController | null = null
let loadGeneration = 0

function revokeObjectUrl(): void {
  if (!objectUrl) return
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(objectUrl)
  }
  objectUrl = null
}

function safeFallbackSrc(): string {
  const fallback = typeof props.fallbackSrc === 'string' ? props.fallbackSrc.trim() : ''
  return isSafeStaticPhotoUrl(fallback) ? fallback : ''
}

function fallbackErrorEvent(): Event {
  if (typeof Event === 'function') return new Event('error')
  return { type: 'error' } as Event
}

function isEvent(value: unknown): value is Event {
  return typeof Event !== 'undefined' && value instanceof Event
}

function setFallback(): void {
  renderedSrc.value = safeFallbackSrc()
}

async function loadPhoto(source: string | null | undefined): Promise<void> {
  const generation = ++loadGeneration
  requestController?.abort()
  requestController = null
  revokeObjectUrl()

  const normalized = typeof source === 'string' ? source.trim() : ''
  setFallback()

  if (!isPersonnelPhotoUrl(normalized)) {
    if (isSafeStaticPhotoUrl(normalized)) renderedSrc.value = normalized
    return
  }

  const controller = new AbortController()
  requestController = controller
  try {
    const blob = await fetchPersonnelPhotoBlob(normalized, controller.signal)
    if (generation !== loadGeneration || controller.signal.aborted) return
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      throw new TypeError('当前浏览器不支持人员照片预览')
    }
    const nextObjectUrl = URL.createObjectURL(blob)
    if (generation !== loadGeneration || controller.signal.aborted) {
      URL.revokeObjectURL(nextObjectUrl)
      return
    }
    objectUrl = nextObjectUrl
    renderedSrc.value = nextObjectUrl
  } catch (error: unknown) {
    if (generation !== loadGeneration || controller.signal.aborted) return
    setFallback()
    emit('error', isEvent(error) ? error : fallbackErrorEvent())
  } finally {
    if (requestController === controller) requestController = null
  }
}

function handleImageLoad(event: Event): void {
  emit('load', event)
}

function handleImageError(event: Event): void {
  if (renderedSrc.value && renderedSrc.value === objectUrl) revokeObjectUrl()
  const fallback = safeFallbackSrc()
  renderedSrc.value = fallback && fallback !== renderedSrc.value ? fallback : ''
  emit('error', event)
}

watch(
  () => [props.src, props.fallbackSrc] as const,
  ([source]) => { void loadPhoto(source) },
  { immediate: true },
)

onBeforeUnmount(() => {
  loadGeneration += 1
  requestController?.abort()
  requestController = null
  revokeObjectUrl()
})
</script>

<template>
  <img
    v-if="renderedSrc"
    v-bind="$attrs"
    :src="renderedSrc"
    :alt="alt"
    :draggable="draggable"
    @load="handleImageLoad"
    @error="handleImageError"
  />
  <span
    v-else
    v-bind="$attrs"
    :class="[fallbackClass, 'personnel-photo-fallback', { 'is-empty-frame': emptyWhenMissing }]"
    role="img"
    :aria-label="alt || undefined"
  >
    <slot v-if="!emptyWhenMissing" name="fallback">{{ fallbackText }}</slot>
  </span>
</template>

<style scoped>
.personnel-photo-fallback {
  display: grid;
  place-items: center;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

/* 空照片框（未打卡）：只保留容器底色/边框，不画任何内容。 */
.personnel-photo-fallback.is-empty-frame {
  background-image: none;
}
</style>
