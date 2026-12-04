<script setup lang="ts">
import { computed, onUnmounted, ref, useId, watch } from 'vue'

const props = defineProps<{ viewport: HTMLElement | null; label: string }>()
const track = ref<HTMLElement | null>(null)
const viewportId = `horizontal-scrollbar-${useId()}`
const scrollLeft = ref(0)
const viewportWidth = ref(0)
const contentWidth = ref(0)
let observer: ResizeObserver | undefined
let cleanup: (() => void) | undefined
let dragging = false
let startX = 0
let startScroll = 0

const maximum = computed(() => Math.max(0, contentWidth.value - viewportWidth.value))
const thumbRatio = computed(() => contentWidth.value ? Math.min(1, viewportWidth.value / contentWidth.value) : 1)
const thumbStyle = computed(() => ({
  width: `${thumbRatio.value * 100}%`,
  left: `${maximum.value ? scrollLeft.value / maximum.value * (1 - thumbRatio.value) * 100 : 0}%`,
}))

function measure() {
  const element = props.viewport
  viewportWidth.value = element?.clientWidth ?? 0
  contentWidth.value = element?.scrollWidth ?? 0
  scrollLeft.value = element?.scrollLeft ?? 0
}

watch(() => props.viewport, (element) => {
  cleanup?.()
  observer?.disconnect()
  if (!element) return
  if (!element.id) element.id = viewportId
  element.addEventListener('scroll', measure, { passive: true })
  cleanup = () => element.removeEventListener('scroll', measure)
  observer = new ResizeObserver(measure)
  observer.observe(element)
  // 表格列数或图表画布宽度变化时也要更新滑块。
  if (element.firstElementChild) observer.observe(element.firstElementChild)
  measure()
}, { flush: 'post', immediate: true })

function onPointerDown(event: PointerEvent) {
  const element = props.viewport
  if (event.button !== 0 || !element || !track.value || !maximum.value) return
  event.preventDefault()
  const bounds = track.value.getBoundingClientRect()
  if (!(event.target as HTMLElement).classList.contains('horizontal-scrollbar__thumb')) {
    const travel = bounds.width * (1 - thumbRatio.value)
    element.scrollLeft = (event.clientX - bounds.left - bounds.width * thumbRatio.value / 2) / travel * maximum.value
  }
  startX = event.clientX
  startScroll = element.scrollLeft
  dragging = true
  track.value.focus({ preventScroll: true })
  track.value.setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent) {
  const element = props.viewport
  if (!dragging || !element || !track.value) return
  // 使用屏幕宽度换算，兼容看板的 transform 缩放。
  const travel = track.value.getBoundingClientRect().width * (1 - thumbRatio.value)
  if (travel > 0) element.scrollLeft = startScroll + (event.clientX - startX) / travel * maximum.value
}

function onPointerUp(event: PointerEvent) {
  dragging = false
  if (track.value?.hasPointerCapture(event.pointerId)) track.value.releasePointerCapture(event.pointerId)
}

function onKeydown(event: KeyboardEvent) {
  const element = props.viewport
  if (!element || !maximum.value) return
  const positions: Record<string, number> = {
    ArrowLeft: element.scrollLeft - 80,
    ArrowRight: element.scrollLeft + 80,
    PageUp: element.scrollLeft - element.clientWidth,
    PageDown: element.scrollLeft + element.clientWidth,
    Home: 0,
    End: maximum.value,
  }
  const position = positions[event.key]
  if (position === undefined) return
  event.preventDefault()
  element.scrollLeft = position
}

onUnmounted(() => {
  cleanup?.()
  observer?.disconnect()
})
</script>

<template>
  <div
    v-if="maximum > 1"
    ref="track"
    class="horizontal-scrollbar"
    role="scrollbar"
    aria-orientation="horizontal"
    :aria-label="label"
    :aria-controls="viewport?.id || viewportId"
    :aria-valuemin="0"
    :aria-valuemax="maximum"
    :aria-valuenow="scrollLeft"
    :aria-disabled="maximum === 0"
    :tabindex="maximum > 0 ? 0 : -1"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @lostpointercapture="dragging = false"
    @keydown="onKeydown"
  >
    <div class="horizontal-scrollbar__thumb" :style="thumbStyle" />
  </div>
</template>

<style scoped>
.horizontal-scrollbar {
  position: relative;
  height: 10px;
  min-width: 0;
  border-radius: 6px;
  background: rgba(6, 103, 159, 0.22);
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
.horizontal-scrollbar:focus {
  outline: 2px solid #02d7e9;
  outline-offset: 2px;
}
.horizontal-scrollbar__thumb {
  position: absolute;
  top: 0;
  height: 100%;
  border-radius: inherit;
  background: rgba(2, 215, 233, 0.6);
  cursor: grab;
}
.horizontal-scrollbar__thumb:active {
  background: rgba(2, 215, 233, 0.85);
  cursor: grabbing;
}
</style>
