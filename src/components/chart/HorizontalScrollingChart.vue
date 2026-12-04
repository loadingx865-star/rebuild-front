<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import BaseChart from '@/components/chart/BaseChart.vue'
import HorizontalScrollbar from '@/components/common/HorizontalScrollbar.vue'
import type { DashboardChartVisualPreset } from '@/chart/dashboardTheme'
import {
  resolveCategoryCanvasMetrics,
  resolveNiceValueAxis,
  resolveSeriesAxisMaximum,
} from '@/chart/horizontalCategoryScroll'
import type { EChartsOptionType } from '@/plugins/echarts'

/**
 * 横向滚动类目柱图外壳：**左侧固定 Y 轴 + 右侧原生横向滚动视口 + 底部自绘滚动条**。
 *
 * 用户口径（2026-10-21，两块看板同一句要求）：
 *   「滚动条左右拖动时是将显示不全的图表柱图拖动出来，不是要做成范围滚动条，
 *     需要实现的效果类似 CSS 的 `overflow: auto` 的那种滚动条，Y 轴需要始终保持在当前位置」。
 *
 * 为什么不用 ECharts `dataZoom`：它是「**范围**滚动条」——滑块只改**数据窗口**，
 * 拖动时横轴标签与柱间距跟着重排，且与 Y 轴同在一张画布上，看起来不是浏览器滚动条。
 * 这里改成：画布按**全部类目**一次画完并撑宽（宽 = 视口宽 × 类目数 ÷ 每屏类目数，
 * 类目不多于一屏时不撑开、连滚动条都不出现），拖动只平移视口 `scrollLeft`，
 * 把右侧藏起来的柱图「拖出来」；Y 轴是**兄弟节点的独立画布**（不在滚动容器里），
 * 两图共用同一组 `min/max/interval`，所以滚动时刻度留在原位、柱高与刻度严格对齐。
 *
 * 接入方：
 *   · KBN-01 线体看板（主要工站产能，HMI / 通用每屏 8 站，通用带固定图例）；
 *   · KBN-08 关键岗位人员出勤（人力堆叠分析，每屏 16 条线体，横轴标签旋转 35°）。
 *
 * 导航只靠底部滚动条（拖动滑块 / 拖视口 / 滚轮 / 键盘），不再提供「页码」按钮：
 * 用户 2026-10-21 明确要求去掉人力堆叠分析图下那组 `‹ 1-16 / 20 ›`。
 *
 * ⚠️ 与单画布唯一的差别：ECharts `legend` 会跟着超宽画布一起横向滚动（画布是视口的子元素），
 *   所以「图例」改用固定层：
 *     · `legendItems` 非空 → 本组件在顶部固定层渲染 HTML 图例（可点击隐藏/恢复系列，
 *       靠 `legend: { show: false, selected }` 生效，Y 轴范围仍按全量数据算，隐藏不跳刻度）；
 *     · 接入方自己有图例（如 KBN-08 面板标题旁的 `.chart-legend`）→ 不传，本组件不渲染。
 */
const props = withDefaults(
  defineProps<{
    /** 会被本组件补齐 `grid` / 固定轴 / 滚动的柱图配置（须描述**全部**类目）。 */
    option: EChartsOptionType
    /** 全部类目数（工站数 / 线体数）。 */
    itemCount: number
    /** 一屏可见类目数（HMI / 通用 8 / 人力堆叠 16）。 */
    visibleCount?: number
    /** 左侧固定 Y 轴栏宽度（布局 px）。 */
    axisWidth?: number
    /** 绘图区顶部内边距（布局 px）：给固定图例带留位置。 */
    gridTop?: number
    /** 绘图区底部内边距（布局 px）：给横轴标签 + 底部滚动条留位置。 */
    gridBottom?: number
    /** 画布内左侧留白（布局 px）：旋转横轴标签的溢出空间。 */
    gridLeft?: number
    /** 右侧留白（布局 px）：画布右边距与滚动条右端对齐。 */
    trailingInset?: number
    /**
     * 底部为自绘滚动条预留的带高（布局 px，0 = 不预留）。
     *
     * 不预留时滚动条浮在画布底部那 10px 上（线体看板的横轴标签就在轴线下方一小段，
     * 那 10px 本来是空白，所以没问题）。横轴标签**旋转**的图（人力堆叠分析）会把这个空白占满，
     * 滚动条就会压住标签 —— 那种情况要传带高，让画布先让出这条带，滚动条落在画布外面。
     */
    scrollbarBand?: number
    /** 顶部固定图例；空数组 = 接入方自带图例，本组件不渲染。 */
    legendItems?: { name: string; color: string }[]
    /** 直接透传给内层 BaseChart 的视觉预设。 */
    visualPreset?: DashboardChartVisualPreset
    /** 无障碍文案前缀，如「主要工站产能」。 */
    title?: string
    /** 无障碍文案里的量词短语，如「个工站」「条线体」。 */
    itemUnit?: string
  }>(),
  {
    visibleCount: 4,
    axisWidth: 68,
    gridTop: 66,
    gridBottom: 46,
    gridLeft: 0,
    scrollbarBand: 0,
    trailingInset: 30,
    legendItems: () => [],
    visualPreset: 'default',
    title: '横向滚动图表',
    itemUnit: '项',
  },
)

const viewport = ref<HTMLElement | null>(null)
const viewportWidth = ref(0)
const viewportHeight = ref(0)
let observer: ResizeObserver | undefined

function measure() {
  const element = viewport.value
  if (!element) return
  // client 尺寸不受大屏 transform 缩放影响，并且已扣除原生滚动条。
  viewportWidth.value = element.clientWidth
  viewportHeight.value = element.clientHeight
}

onMounted(() => {
  measure()
  observer = new ResizeObserver(measure)
  if (viewport.value) observer.observe(viewport.value)
  window.addEventListener('resize', measure)
})
onUnmounted(() => {
  observer?.disconnect()
  window.removeEventListener('resize', measure)
})
watch(
  () => [props.itemCount, props.visibleCount, props.gridLeft],
  async () => {
    await nextTick()
    measure()
  },
)

const canvasMetrics = computed(() =>
  resolveCategoryCanvasMetrics(viewportWidth.value, props.itemCount, props.visibleCount, props.gridLeft),
)
const chartStyle = computed(() => ({ width: `${canvasMetrics.value.canvasWidth}px`, height: `${viewportHeight.value}px` }))

const rootStyle = computed(() => ({
  '--station-chart-axis-width': `${props.axisWidth}px`,
  '--station-chart-trailing-inset': `${props.trailingInset}px`,
  '--horizontal-scrolling-chart-scrollbar-band': `${Math.max(0, props.scrollbarBand)}px`,
}))

// 两张图共用全部数据算出的刻度；滚动不会改变 Y 轴范围（堆叠柱按类目合计算上限）。
const yAxis = computed(() => {
  const original = Array.isArray(props.option.yAxis) ? props.option.yAxis[0] : props.option.yAxis
  const series = Array.isArray(props.option.series) ? props.option.series : []
  return { ...original, ...resolveNiceValueAxis(resolveSeriesAxisMaximum(series)) }
})

/** 图例点击状态：只有显式关闭（false）才隐藏，默认全部可见。 */
const legendSelection = ref<Record<string, boolean>>({})
const isLegendActive = (name: string) => legendSelection.value[name] !== false
function toggleLegend(name: string) {
  legendSelection.value = { ...legendSelection.value, [name]: !isLegendActive(name) }
}

const barsOption = computed<EChartsOptionType>(() => ({
  ...props.option,
  // 所有柱条都在同一张画布上；由 DOM 滚动视口裁切，不使用 ECharts dataZoom。
  dataZoom: [],
  // 图例由固定层 HTML 渲染（见模板），这里只保留「选中态」用于隐藏系列。
  ...(props.legendItems.length ? { legend: { show: false, selected: legendSelection.value } } : {}),
  grid: { left: props.gridLeft, right: 0, top: props.gridTop, bottom: props.gridBottom },
  yAxis: {
    ...yAxis.value,
    // 轴名与刻度由固定轴画布独家渲染，避免随画布横向平移。
    name: '',
    axisLine: { show: false },
    axisLabel: { show: false },
    axisTick: { show: false },
  },
}))
const axisOption = computed<EChartsOptionType>(() => ({
  animation: false,
  grid: { left: props.axisWidth - 1, right: 0, top: props.gridTop, bottom: props.gridBottom },
  xAxis: { type: 'category', show: false },
  yAxis: { ...yAxis.value, splitLine: { show: false } },
  series: [],
}))

const viewportLabel = computed(
  () =>
    `${props.title}，共 ${props.itemCount} ${props.itemUnit}，每屏最多 ${props.visibleCount} ${props.itemUnit}，可拖动底部滚动条浏览`,
)
</script>

<template>
  <div
    class="horizontal-scrolling-chart"
    :style="rootStyle"
    :data-item-count="itemCount"
    :data-visible-count="visibleCount"
  >
    <div
      v-if="legendItems.length"
      class="horizontal-scrolling-chart__legend"
      :style="{ left: `${axisWidth}px`, right: `${trailingInset}px` }"
    >
      <button
        v-for="item in legendItems"
        :key="item.name"
        type="button"
        class="horizontal-scrolling-chart__legend-item"
        :class="{ 'is-off': !isLegendActive(item.name) }"
        :aria-pressed="isLegendActive(item.name)"
        :title="`点击${isLegendActive(item.name) ? '隐藏' : '显示'}「${item.name}」`"
        @click="toggleLegend(item.name)"
      >
        <i class="horizontal-scrolling-chart__legend-swatch" :style="{ background: item.color }" aria-hidden="true" />{{ item.name }}
      </button>
    </div>
    <div class="horizontal-scrolling-chart__axis" :style="{ height: `${viewportHeight}px` }">
      <BaseChart v-if="viewportHeight" :option="axisOption" :visual-preset="visualPreset" :not-merge="true" />
    </div>
    <div
      ref="viewport"
      class="horizontal-scrolling-chart__viewport"
      tabindex="0"
      :aria-label="viewportLabel"
    >
      <div class="horizontal-scrolling-chart__canvas" :style="chartStyle">
        <BaseChart
          v-if="viewportWidth && viewportHeight"
          :option="barsOption"
          :visual-preset="visualPreset"
          :not-merge="true"
        />
      </div>
    </div>
    <HorizontalScrollbar class="horizontal-scrolling-chart__scrollbar" :viewport="viewport" label="图表横向滚动条" />
  </div>
</template>

<style scoped>
.horizontal-scrolling-chart {
  position: relative;
  display: grid;
  grid-template-columns: var(--station-chart-axis-width, 68px) minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  padding-right: var(--station-chart-trailing-inset, 30px);
  /* 滚动条带：给底部自绘滚动条留出画布之外的独立一条（0 = 浮在画布底部空白处）。 */
  padding-bottom: var(--horizontal-scrolling-chart-scrollbar-band, 0px);
  /* 与下方表格/面板留出间距（不含滚动条带）。 */
  margin-bottom: 12px;
}
/* 固定图例：不跟随横向滚动，浮在绘图区上方的空带里（不占布局高度）。 */
.horizontal-scrolling-chart__legend {
  position: absolute;
  top: 8px;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  height: 20px;
  pointer-events: none;
}
.horizontal-scrolling-chart__legend-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: #fff;
  font-family: inherit;
  font-size: 16px;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
  pointer-events: auto;
}
.horizontal-scrolling-chart__legend-item.is-off {
  opacity: 0.38;
}
.horizontal-scrolling-chart__legend-swatch {
  /* 与改前 ECharts 图例色块（默认 roundRect 14×10 一档）尽量接近。 */
  width: 14px;
  height: 10px;
  border-radius: 2px;
}
.horizontal-scrolling-chart__axis {
  min-height: 0;
  overflow: hidden;
}
.horizontal-scrolling-chart__viewport {
  min-width: 0;
  min-height: 0;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  /* 滚动条独立渲染；仅在内容横向溢出时显示，避免系统设置导致滑块消失。 */
  scrollbar-width: none;
}
.horizontal-scrolling-chart__viewport::-webkit-scrollbar {
  display: none;
}
.horizontal-scrolling-chart__scrollbar {
  position: absolute;
  right: var(--station-chart-trailing-inset, 30px);
  bottom: 0;
  left: var(--station-chart-axis-width, 68px);
  grid-column: 2;
}
</style>
