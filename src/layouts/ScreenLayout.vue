<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { resolveDashboardCanvasProfile, resolveDashboardScale } from '@/config/screen.config'
import { enterDisplayFullscreen } from '@/utils/displayFullscreen'
import { consumeDisplayFullscreenRequest } from '@/utils/portalPreviewSession'
import { useDetailTableRowSnapAll } from '@/composables/useDetailTableRowSnap'

const route = useRoute()
const viewportRef = ref<HTMLElement | null>(null)
const canvasRef = ref<HTMLElement | null>(null)
useDetailTableRowSnapAll(canvasRef)
const viewportSize = ref({ width: 0, height: 0 })
let resizeObserver: ResizeObserver | null = null

const canvas = computed(() =>
  resolveDashboardCanvasProfile(String(route.meta.canvasProfile ?? route.name ?? '')),
)
const isNativeCanvas = computed(() => canvas.value.scaleMode === 'native')
const dashboardScale = computed(() =>
  resolveDashboardScale(viewportSize.value.width, viewportSize.value.height, canvas.value, {
    allowUpscale: true,
  }),
)
const designWidth = computed(() =>
  isNativeCanvas.value ? dashboardScale.value.frameWidth : canvas.value.designWidth,
)
const designHeight = computed(() =>
  isNativeCanvas.value ? dashboardScale.value.frameHeight : canvas.value.designHeight,
)
const frameStyle = computed(() => {
  if (isNativeCanvas.value) {
    return { width: '100%', height: '100%' }
  }
  return {
    width: dashboardScale.value.frameWidth + 'px',
    height: dashboardScale.value.frameHeight + 'px',
  }
})
const canvasStyle = computed(() => ({
  width: designWidth.value + 'px',
  height: designHeight.value + 'px',
  transform: isNativeCanvas.value
    ? 'none'
    : `scale(${dashboardScale.value.scaleX}, ${dashboardScale.value.scaleY})`,
  '--dashboard-design-width': designWidth.value + 'px',
  '--dashboard-design-height': designHeight.value + 'px',
}))

function updateViewportSize() {
  const element = viewportRef.value
  if (!element) return
  viewportSize.value = {
    width: element.clientWidth,
    height: element.clientHeight,
  }
}

function notifyDashboardResize() {
  nextTick(() => window.dispatchEvent(new CustomEvent('dashboard:scaleChange')))
}

async function tryEnterRequestedDisplayFullscreen(): Promise<void> {
  if (!consumeDisplayFullscreenRequest()) return
  await enterDisplayFullscreen()
  nextTick(updateViewportSize)
}

watch(canvas, () => nextTick(updateViewportSize))
watch(dashboardScale, notifyDashboardResize)
watch(() => route.fullPath, () => {
  void tryEnterRequestedDisplayFullscreen()
})

onMounted(() => {
  updateViewportSize()
  resizeObserver = new ResizeObserver(updateViewportSize)
  if (viewportRef.value) resizeObserver.observe(viewportRef.value)
  window.addEventListener('resize', updateViewportSize)
  void tryEnterRequestedDisplayFullscreen()
})

onUnmounted(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  window.removeEventListener('resize', updateViewportSize)
})
</script>

<template>
  <section
    ref="viewportRef"
    class="screen-layout-viewport"
    :data-canvas-profile="canvas.id"
    :data-scale-mode="canvas.scaleMode"
  >
    <div class="screen-layout-frame" :style="frameStyle">
      <div
        ref="canvasRef"
        class="screen-layout-canvas"
        :class="{ 'is-native-canvas': isNativeCanvas }"
        :style="canvasStyle"
      >
        <slot />
      </div>
    </div>
  </section>
</template>

<style scoped>
.screen-layout-viewport {
  width: 100%;
  height: 100%;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  background: #0a1628;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] {
  align-items: stretch;
  justify-content: stretch;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-frame {
  width: 100% !important;
  height: 100% !important;
}

.screen-layout-frame {
  position: relative;
  flex: 0 0 auto;
  overflow: hidden;
}

.screen-layout-canvas {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: left top;
}

.screen-layout-canvas.is-native-canvas {
  position: relative;
  transform: none !important;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep(.dashboard-container) {
  display: flex !important;
  flex-direction: column !important;
  min-height: 0 !important;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep(.main-content) {
  flex: 1 1 0 !important;
  min-height: 0 !important;
}

/* Match Portal's 1:6:3 vertical contract for Central Control. */
.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='central-control'] .kpi-strip) {
  flex: 1 1 0 !important;
  min-height: 0 !important;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='central-control'] .main-content) {
  flex: 9 1 0 !important;
  min-height: 0 !important;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='feeder-maintenance'] .main-content) {
  display: grid !important;
  flex: 1 1 0 !important;
  min-height: 0 !important;
  height: 100% !important;
  overflow: hidden !important;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='feeder-maintenance'] .detail-table-panel) {
  min-height: 0 !important;
  max-height: 100% !important;
  overflow: hidden !important;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep(.section-2) {
  flex: 1 1 0 !important;
  min-height: 0 !important;
  overflow: hidden !important;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='zero-defect'] .main-content) {
  display: grid !important;
  /*
   * R66-2：上段 = 内容高（KPI 带 + 本段带，两个令牌定死），表格区 = 剩余全部。
   * 改前是 `2fr 3fr` —— 上段高度与内容无关，本段带想按蓝图变矮也做不到。
   * ⚠️ 必须 `align-content: start`，否则剩余空间会被摊给 auto 行。
   * ⚠️ 本规则的优先级高于看板自己的样式表（这一层带 !important + 更高权重），改布局必须改这里。
   */
  grid-template-rows: auto minmax(0, 1fr) !important;
  align-content: start !important;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='zero-defect'] .main-content-meta) {
  flex: 0 0 auto;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='zero-defect'] .main-content-upper > .section-1-chart-row) {
  /* R66-2：KPI 带 + 本段带的高度由令牌定死（300 / 168；本段带 = 蓝图 `.section-1-bottom` 的 104px × 1.55），
     上段因此是内容高，省下的高度全部落到下方 3 张表。改前 `flex: 1 1 0` 会把它撑满上段。 */
  flex: 0 0 auto !important;
  height: calc(
    var(--zd-section1-top-max, 300px) + var(--zd-shift-metrics-height, 168px) + var(--space-md, 8px)
  ) !important;
  min-height: 0 !important;
  overflow: hidden !important;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='zero-defect'] .section-1--stacked) {
  display: contents !important;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='zero-defect'] .section-chart) {
  grid-column: 3 !important;
  grid-row: 1 !important;
  flex: 0 0 auto !important;
  width: 100% !important;
  min-height: 0 !important;
  height: 100% !important;
  max-height: 100% !important;
  align-self: stretch !important;
  overflow: hidden !important;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='zero-defect'] .section-2) {
  flex: none !important;
  min-height: 0 !important;
  height: 100% !important;
  overflow: hidden !important;
  display: grid !important;
  grid-template-columns: minmax(0, 1fr) !important;
  grid-template-rows: repeat(3, minmax(0, 1fr)) !important;
  align-items: stretch !important;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='zero-defect'] .section-2 > .beat-table),
.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='zero-defect'] .section-2 > .dt-table),
.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='zero-defect'] .section-2 > .defect-table) {
  height: auto !important;
  min-height: 0 !important;
  overflow: hidden !important;
  align-self: stretch !important;
}

.screen-layout-viewport[data-canvas-profile='production-2k'] .screen-layout-canvas :deep([data-dashboard='zero-defect'] .section-2 .table-wrapper) {
  flex: 0 0 auto !important;
  flex-shrink: 0 !important;
  min-height: 0 !important;
  overflow-x: auto !important;
  overflow-y: auto !important;
}

.screen-layout-canvas :deep(.tech-dashboard),
.screen-layout-canvas :deep(.dashboard-bg),
.screen-layout-canvas :deep(.dashboard-container) {
  width: var(--dashboard-design-width) !important;
  height: var(--dashboard-design-height) !important;
  min-height: 0 !important;
  overflow: hidden !important;
}

.screen-layout-canvas :deep(.tech-dashboard) {
  position: relative !important;
  top: auto !important;
  left: auto !important;
}

.screen-layout-canvas :deep(.content-grid) {
  min-height: 0 !important;
  overflow: hidden !important;
}

.screen-layout-canvas :deep(.row),
.screen-layout-canvas :deep([class*='row-']) {
  min-height: 0 !important;
}

.screen-layout-canvas :deep(.col),
.screen-layout-canvas :deep([class*='col-']) {
  min-height: 0 !important;
}

.screen-layout-canvas :deep(.section-card) {
  min-height: 0 !important;
}

.screen-layout-canvas :deep(.table-wrapper) {
  overflow: auto;
}
</style>
