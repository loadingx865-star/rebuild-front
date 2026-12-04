<script setup lang="ts">
import { nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import type { ECharts } from '@/plugins/echarts'

const props = defineProps<{ chart: ECharts | null }>()
interface ScreenLine { x1: number; y1: number; x2: number; y2: number; color: string }
const lines = ref<ScreenLine[]>([])
const target = ref<HTMLElement | null>(null)
const strokeWidth = ref(1)
let frame = 0
let active = false
let observedChart: ECharts | null = null
let resizeObserver: ResizeObserver | null = null
let loadingObserver: MutationObserver | null = null

/** Only opt-in charts use this layer: it stays outside the scaled dashboard canvas. */
function syncAxes() {
  const chart = props.chart
  if (!active || !chart || chart.isDisposed()) { lines.value = []; return }
  const host = chart.getDom()
  const rect = host.getBoundingClientRect()
  if (!host.isConnected || rect.width <= 0 || rect.height <= 0) { lines.value = []; return }
  // The loading mask lives inside the transformed canvas. Keep its stacking order intact.
  const canvas = host.closest('.screen-layout-canvas')
  if (canvas?.querySelector('.snapshot-loading-overlay')) { lines.value = []; return }
  target.value = document.fullscreenElement instanceof HTMLElement ? document.fullscreenElement : document.body
  const dpr = window.devicePixelRatio || 1
  strokeWidth.value = 1 / dpr
  // A physical-pixel centre gives both orientations one fully opaque pixel, even at fractional scale.
  const centre = (value: number) => (Math.floor(value * dpr) + 0.5) / dpr
  const edge = (value: number) => Math.round(value * dpr) / dpr
  const scaleX = rect.width / chart.getWidth()
  const scaleY = rect.height / chart.getHeight()
  const out: ScreenLine[] = []
  // Read the lines ECharts actually positioned, including onZero and aligned grids.
  // Keep this optional layer inert if a future ECharts version changes its view API.
  type AxisModel = unknown
  type AxisView = { group: { traverse: (visit: (el: {
    type?: string; anid?: string; shape?: { x1: number; x2: number; y1: number; y2: number }
  }) => void) => void } }
  const reader = chart as unknown as {
    getModel: () => { getComponent: (key: string, index: number) => AxisModel }
    getViewOfComponentModel: (model: AxisModel) => AxisView | undefined
  }
  try {
    const option = chart.getOption() as Record<string, unknown>
    for (const key of ['xAxis', 'yAxis']) {
      const axes = option[key] as Array<{ axisLine?: { show?: boolean | string; lineStyle?: { color?: string } } }> | undefined
      axes?.forEach((axis, index) => {
        if (axis.axisLine?.show === false) return
        const color = axis.axisLine?.lineStyle?.color
        if (!color || typeof color !== 'string') return
        reader.getViewOfComponentModel(reader.getModel().getComponent(key, index))?.group.traverse((el) => {
          if (el.type !== 'line' || el.anid !== 'line' || !el.shape) return
          const s = el.shape
          const horizontal = Math.abs(s.y2 - s.y1) < 0.01
          const vertical = Math.abs(s.x2 - s.x1) < 0.01
          if (!horizontal && !vertical) return
          out.push({
            x1: (vertical ? centre : edge)(rect.left + s.x1 * scaleX),
            x2: (vertical ? centre : edge)(rect.left + s.x2 * scaleX),
            y1: (horizontal ? centre : edge)(rect.top + s.y1 * scaleY),
            y2: (horizontal ? centre : edge)(rect.top + s.y2 * scaleY),
            color,
          })
        })
      })
    }
  } catch { /* Original chart axes remain available as the fallback. */ }
  lines.value = out
}

function schedule() {
  if (!active || frame) return
  frame = requestAnimationFrame(() => { frame = 0; syncAxes() })
}
function observeChart() {
  observedChart?.off('finished', schedule)
  resizeObserver?.disconnect()
  loadingObserver?.disconnect()
  observedChart = active ? props.chart : null
  observedChart?.on('finished', schedule)
  if (observedChart && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(schedule)
    resizeObserver.observe(observedChart.getDom())
  }
  const canvas = observedChart?.getDom().closest('.screen-layout-canvas')
  if (canvas) {
    loadingObserver = new MutationObserver(schedule)
    loadingObserver.observe(canvas, { childList: true, subtree: true })
  }
  schedule()
}
function attach() {
  if (active) return
  active = true
  window.addEventListener('dashboard:scaleChange', schedule)
  window.addEventListener('resize', schedule)
  window.addEventListener('scroll', schedule, true)
  document.addEventListener('fullscreenchange', schedule)
  observeChart()
  void nextTick(schedule)
}
function detach() {
  active = false
  if (frame) cancelAnimationFrame(frame)
  frame = 0
  observedChart?.off('finished', schedule)
  observedChart = null
  resizeObserver?.disconnect()
  resizeObserver = null
  loadingObserver?.disconnect()
  loadingObserver = null
  window.removeEventListener('dashboard:scaleChange', schedule)
  window.removeEventListener('resize', schedule)
  window.removeEventListener('scroll', schedule, true)
  document.removeEventListener('fullscreenchange', schedule)
  lines.value = []
}
watch(() => props.chart, observeChart, { flush: 'post' })
onMounted(attach)
onActivated(attach)
onDeactivated(detach)
onUnmounted(detach)
</script>

<template>
  <Teleport v-if="target && lines.length" :to="target">
    <svg class="screen-pixel-axes" aria-hidden="true" focusable="false">
      <line
        v-for="(line, index) in lines" :key="index"
        :x1="line.x1" :y1="line.y1" :x2="line.x2" :y2="line.y2"
        :stroke="line.color" :stroke-width="strokeWidth" shape-rendering="crispEdges" />
    </svg>
  </Teleport>
</template>

<style scoped>
.screen-pixel-axes {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 1;
}
</style>
