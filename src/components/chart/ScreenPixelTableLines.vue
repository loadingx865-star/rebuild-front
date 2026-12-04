<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'

const props = defineProps<{
  host: HTMLElement | null
  color: string
  /** Opt-in border targets; central HMI keeps its existing table-only defaults. */
  borderSelector?: string
  viewportSelector?: string
  frozenColumnSelector?: string
  /** Grid cells separated by a CSS gap need a screen-pixel line in that gap. */
  rowSeparatorSelector?: string
  /**
   * 行分隔线的颜色。行分隔线画在**格子底色之上**（调用方把 CSS 间隙归零时，间隙不再是底色透出的深色），
   * 所以这里需要一个不透明的颜色，才能保证压在任何状态色（正常绿/预警橙/超期红）上都一样深。
   * 不传时沿用 `color`（描边为深色背景上的半透明线）。
   */
  rowSeparatorColor?: string
}>()
const emit = defineEmits<{ ready: [value: boolean] }>()
interface Line { x1: number; y1: number; x2: number; y2: number }
const lines = ref<Line[]>([])
// 行分隔线单独一条 path：它们压在有底色的格子上，需要一个不透明颜色。
const rowLines = ref<Line[]>([])
// A single stroke paints overlapping segments once, keeping translucent borders
// equally bright in both directions and at shared cell edges.
const toPath = (list: Line[]) => list.map(({ x1, y1, x2, y2 }) => `M${x1},${y1}L${x2},${y2}`).join(' ')
const linePath = computed(() => toPath(lines.value))
const rowLinePath = computed(() => toPath(rowLines.value))
const target = ref<HTMLElement | null>(null)
const strokeWidth = ref(1)
let active = false
let frame = 0
let resizeObserver: ResizeObserver | undefined
let mutationObserver: MutationObserver | undefined
let loadingObserver: MutationObserver | undefined

function clear() {
  lines.value = []
  rowLines.value = []
  emit('ready', false)
}

function sync() {
  const host = props.host
  if (!active || !host?.isConnected) { clear(); return }
  const rect = host.getBoundingClientRect()
  const canvas = host.closest('.screen-layout-canvas, .portal-display-root')
  if (!rect.width || !rect.height || canvas?.querySelector('.snapshot-loading-overlay')) { clear(); return }
  target.value = document.fullscreenElement instanceof HTMLElement ? document.fullscreenElement : document.body
  // Match ScreenPixelAxes: one physical pixel, aligned to pixel centres.
  const dpr = window.devicePixelRatio || 1
  strokeWidth.value = 1 / dpr
  const centre = (value: number) => (Math.floor(value * dpr) + 0.5) / dpr
  const edge = (value: number) => Math.round(value * dpr) / dpr
  const unique = new Map<string, Line>()
  const add = (line: Line) => {
    if (line.x1 === line.x2 && line.y1 === line.y2) return
    unique.set(Object.values(line).join(':'), line)
  }

  for (const cell of host.querySelectorAll<HTMLElement>(props.borderSelector ?? 'th, td')) {
    const box = cell.getBoundingClientRect()
    const style = getComputedStyle(cell)
    const viewport = cell.closest(props.viewportSelector ?? '.project-table-viewport')?.getBoundingClientRect() ?? rect
    const clip = {
      left: Math.max(rect.left, viewport.left), right: Math.min(rect.right, viewport.right),
      top: Math.max(rect.top, viewport.top), bottom: Math.min(rect.bottom, viewport.bottom),
    }
    // Scrolling cells are covered by the opaque sticky first column. Do not
    // redraw their borders over that column in the screen-level SVG layer.
    if (props.frozenColumnSelector && cell.matches('th, td') && !cell.matches(props.frozenColumnSelector)) {
      const frozen = cell.parentElement?.querySelector<HTMLElement>(props.frozenColumnSelector)
      if (frozen) clip.left = Math.max(clip.left, frozen.getBoundingClientRect().right)
    }
    if (box.right <= clip.left || box.left >= clip.right || box.bottom <= clip.top || box.top >= clip.bottom) continue
    const horizontal = (y: number, width: string) => {
      if (!parseFloat(width) || y < clip.top - 0.5 || y > clip.bottom + 0.5) return
      add({ x1: edge(Math.max(box.left, clip.left)), x2: edge(Math.min(box.right, clip.right)), y1: centre(y), y2: centre(y) })
    }
    const vertical = (x: number, width: string) => {
      if (!parseFloat(width) || x < clip.left - 0.5 || x > clip.right + 0.5) return
      add({ x1: centre(x), x2: centre(x), y1: edge(Math.max(box.top, clip.top)), y2: edge(Math.min(box.bottom, clip.bottom)) })
    }
    horizontal(box.top, style.borderTopWidth)
    horizontal(box.bottom, style.borderBottomWidth)
    vertical(box.left, style.borderLeftWidth)
    vertical(box.right, style.borderRightWidth)
  }
  rowLines.value = []
  if (props.rowSeparatorSelector) {
    for (const cell of host.querySelectorAll<HTMLElement>(props.rowSeparatorSelector)) {
      const next = cell.nextElementSibling
      if (!(next instanceof HTMLElement) || !next.matches(props.rowSeparatorSelector)) continue
      const box = cell.getBoundingClientRect()
      const nextBox = next.getBoundingClientRect()
      const y = (box.bottom + nextBox.top) / 2
      if (y < rect.top || y > rect.bottom) continue
      const line = {
        x1: edge(Math.max(rect.left, box.left)), x2: edge(Math.min(rect.right, box.right)),
        y1: centre(y), y2: centre(y),
      }
      rowLines.value.push(line)
    }
  }
  lines.value = [...unique.values()]
  emit('ready', lines.value.length > 0 || rowLines.value.length > 0)
}

function schedule() {
  if (!active || frame) return
  frame = requestAnimationFrame(() => { frame = 0; sync() })
}

function observe() {
  resizeObserver?.disconnect()
  mutationObserver?.disconnect()
  loadingObserver?.disconnect()
  const host = props.host
  if (!active || !host) return
  resizeObserver = new ResizeObserver(schedule)
  resizeObserver.observe(host)
  host.querySelectorAll('table').forEach((table) => resizeObserver?.observe(table))
  mutationObserver = new MutationObserver(schedule)
  mutationObserver.observe(host, { childList: true, characterData: true, subtree: true })
  const canvas = host.closest('.screen-layout-canvas, .portal-display-root')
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
  observe()
  void nextTick(schedule)
}

function detach() {
  active = false
  if (frame) cancelAnimationFrame(frame)
  frame = 0
  resizeObserver?.disconnect()
  mutationObserver?.disconnect()
  loadingObserver?.disconnect()
  window.removeEventListener('dashboard:scaleChange', schedule)
  window.removeEventListener('resize', schedule)
  window.removeEventListener('scroll', schedule, true)
  document.removeEventListener('fullscreenchange', schedule)
  clear()
}

watch(() => [props.host, props.borderSelector, props.viewportSelector, props.frozenColumnSelector, props.rowSeparatorSelector], observe, { flush: 'post' })
onMounted(attach)
onActivated(attach)
onDeactivated(detach)
onUnmounted(detach)
</script>

<template>
  <Teleport v-if="target && (lines.length || rowLines.length)" :to="target">
    <svg class="screen-pixel-table-lines" aria-hidden="true" focusable="false">
      <path
        v-if="lines.length"
        :d="linePath" fill="none"
        :stroke="color" :stroke-width="strokeWidth" shape-rendering="crispEdges" />
      <path
        v-if="rowLines.length"
        :d="rowLinePath" fill="none"
        :stroke="rowSeparatorColor ?? color" :stroke-width="strokeWidth" shape-rendering="crispEdges" />
    </svg>
  </Teleport>
</template>

<style scoped>
.screen-pixel-table-lines {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 1;
}
</style>
