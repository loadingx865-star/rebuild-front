<script setup lang="ts">
/**
 * 关键岗位人员出勤分析看板
 *
 * 用同一批线体人力数据承载四个阅读层级：顶部总览、状态分布、人力堆叠分析、线体实时明细。
 */

import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { EChartsOptionType } from '@/plugins/echarts'
import * as echarts from 'echarts'
import BaseChart from '@/components/chart/BaseChart.vue'
import HorizontalScrollingChart from '@/components/chart/HorizontalScrollingChart.vue'
import {
  resolveRotatedLabelPad,
  resolveRotatedLabelSpace,
  resolveSeriesAxisMaximum,
  resolveValueAxisColumnWidth,
} from '@/chart/horizontalCategoryScroll'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import IndustrialIcon from '@/components/dashboard/IndustrialIcon.vue'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import { chartColors, chartRgba } from '@/config/chartColors'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { fetchKeyPersonnelAttendanceSnapshot } from '@/api/legacyDashboardSnapshots'
import {
  buildDashboardSnapshotScopeKey,
  dashboardSnapshotAuthScopeFrom,
} from '@/api/dashboardSnapshotScope'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import { releaseDetailTableRowSnapForElement } from '@/composables/useDetailTableRowSnap'
import { globalWSManager } from '@/websocket/globalManager'
import { useAuthStore } from '@/store'

interface LineAttendanceItem {
  lineName: string
  required: number
  actual: number
  difference: number
  attendanceRate: number
  processSection?: string
  workshop?: string
}

type LineStatus = 'full' | 'shortage' | 'severe'
type LineDetailFilter = 'all' | 'difference'
/** R32：线体实时明细状态列收敛后的两分类（与状态分布环形图口径一致）。 */
type LineAttendanceStatus = 'full' | 'absent'
/** R64：状态分布两张环形图共用的两分类键（满勤/出勤 · 缺勤）。 */
type AttendanceBucketKey = 'full' | 'absent'
/** 明细行差异等级，对应原型状态列原有四类：满勤 / 人力富余 / 缺员 / 严重缺员。 */
type LineDifferenceLevel = 'full' | 'surplus' | 'shortage' | 'severe'

const props = withDefaults(
  defineProps<{
    previewQuery?: Record<string, string>
    previewScope?: Record<string, string | undefined>
  }>(),
  {
    previewQuery: () => ({}),
    previewScope: () => ({}),
  },
)

const route = useRoute()
const authStore = useAuthStore()
const apiMode = isDashboardApiMode()
const portalQuery = computed(() => buildDashboardQuery(route.query, props.previewQuery))
const canLoadSnapshot = computed(
  () => apiMode && Boolean(String(portalQuery.value.routeId ?? '').trim()),
)
const snapshotScopeKey = computed(() => buildDashboardSnapshotScopeKey({
  dashboardCode: 'KEY_POSITION_ATTENDANCE',
  routeId: String(portalQuery.value.routeId ?? '').trim(),
  query: portalQuery.value,
  authScope: dashboardSnapshotAuthScopeFrom(authStore.activeScope, props.previewScope),
}))

const dataLoadedAt = ref<string | null>(null)
const manufacturingDept = ref('')
const lineDetailFilter = ref<LineDetailFilter>('all')
const lineAttendanceData = ref<LineAttendanceItem[]>([])
const detailTableWrapRef = ref<HTMLElement | null>(null)

function resetDetailTableWrapLayout() {
  const wrap = detailTableWrapRef.value
  if (!wrap) return
  releaseDetailTableRowSnapForElement(wrap)
  wrap.style.removeProperty('flex')
  wrap.style.removeProperty('height')
  wrap.style.removeProperty('max-height')
  wrap.style.removeProperty('min-height')
  wrap.style.removeProperty('--detail-table-scroll-padding-top')
}

const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchKeyPersonnelAttendanceSnapshot(portalQuery.value, refreshOptions),
  {
    enabled: canLoadSnapshot,
    scopeKey: snapshotScopeKey,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: canLoadSnapshot,
  hasRows: () => (apiSnapshot.data.value?.lineAttendanceData.length ?? 0) > 0,
})

const {
  showExitFullscreen,
  exitToPortal,
  loadedAtSource,
  dataLoadedDateParts,
  dataLoadedTimeLabel,
  dataLoadedStale,
  staleMinutesLabel,
} = useDashboardHeaderChrome({
  apiMode,
  apiSnapshot: apiMode ? apiSnapshot : undefined,
  localLoadedAt: dataLoadedAt,
})

if (apiMode) {
  manufacturingDept.value = ''
  lineAttendanceData.value = []
}

watch(apiSnapshot.data, (data) => {
  if (!data) return
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
  if (data.manufacturingDept) manufacturingDept.value = data.manufacturingDept
  lineAttendanceData.value = data.lineAttendanceData
})

const getLineStatus = (item: LineAttendanceItem): LineStatus => {
  if (item.attendanceRate >= 100) return 'full'
  if (item.attendanceRate >= 92) return 'shortage'
  return 'severe'
}

/** R64：两张环形图统一沿用原有状态语义色（满勤绿 / 缺勤红）。 */
const attendanceBucketColors: Record<AttendanceBucketKey, string> = {
  full: '#2EE676',
  absent: '#FF453A',
}

/**
 * 图表内文字字号 —— 用户 2026-09-29：「柱状图…字体采用与表头字体一致大小」。
 *
 * 明细表表头是 CSS `clamp(17px, 2.3vh, 22px)`，在现场分辨率（2K 2560×1440 / FHD 1920×1080）
 * 恒为 **22px**；ECharts 的 canvas 文字不吃 CSS 的 clamp/vh，所以这里直接用设计值 22px 对齐。
 *
 * 上限由横轴 band 宽度定：固定显示 16 条线体时 band ≈ 74px，柱顶「12/12」在 22px ≈ 55px，
 * 还留 19px 空隙；再大就会出现相邻柱顶数值相接（要再大必须先减 `WORKFORCE_VISIBLE_LINE_COUNT`）。
 *
 * ⚠️ 刻意**不**随视口变：同一张图在不同分辨率下文字大小抖动，比“小视口下略大于 CSS 表头”更难接受。
 * 改表头字号时务必同步改本常量（两处必须一致，否则又回到“图里字和表头不一样大”）。
 */
const CHART_FONT_SIZE = 22

interface AttendanceBucket {
  key: AttendanceBucketKey
  label: string
  color: string
  value: number
}

const scopedLineAttendanceData = computed(() => {
  const all = lineAttendanceData.value
  const workshop = String(portalQuery.value.workshop ?? '').trim()
  // New snapshots carry the TBLSEG workshop of each line; older facts do not, so only apply
  // the workshop predicate when the dimension is actually present.
  const supportsWorkshop = all.some((item) => String(item.workshop || '').trim())
  const workshopScoped = workshop && supportsWorkshop
    ? all.filter((item) => String(item.workshop || '').trim() === workshop)
    : all
  const processSection = String(portalQuery.value.processSection ?? '').trim()
  // Only an older snapshot without the process-section dimension may fall back to all rows.
  // A supported dimension with zero matches is a legitimate empty result, not a reason to
  // show other processes and include them in the headcount summary.
  const supportsProcessSection = all.some((item) => String(item.processSection || '').trim())
  if (!processSection || !supportsProcessSection) return workshopScoped
  return workshopScoped.filter(
    (item) => (item.processSection || '').trim() === processSection,
  )
})

const attendanceSummary = computed(() =>
  scopedLineAttendanceData.value.reduce(
    (summary, item) => {
      summary.required += item.required
      summary.actual += item.actual
      if (item.difference < 0) {
        summary.shortageLines += 1
        summary.shortage += Math.abs(item.difference)
      } else if (item.difference > 0) {
        summary.surplusLines += 1
      }
      if (item.required > summary.peakRequired) {
        summary.peakRequired = item.required
        summary.peakLine = item.lineName
      }
      return summary
    },
    {
      required: 0,
      actual: 0,
      shortage: 0,
      shortageLines: 0,
      surplusLines: 0,
      peakRequired: 0,
      peakLine: '',
    },
  ),
)

const totalLines = computed(() => scopedLineAttendanceData.value.length)
const overallRate = computed(() =>
  attendanceSummary.value.required > 0
    ? Number(((attendanceSummary.value.actual / attendanceSummary.value.required) * 100).toFixed(1))
    : 0,
)

/**
 * R64：线体出勤数汇总 —— 只保留「满勤 / 缺勤」两分类。
 *
 * 口径与明细状态列一致：`difference >= 0`（含人力富余）记满勤，`difference < 0` 记缺勤；
 * 两片相加恒等于环形图中心的「总线体数」。
 */
const lineAttendanceSegments = computed<AttendanceBucket[]>(() => {
  const data = scopedLineAttendanceData.value
  const total = data.length
  const absent = data.filter((item) => item.difference < 0).length
  const full = total - absent
  return [
    { key: 'full', label: '满勤', color: attendanceBucketColors.full, value: full },
    { key: 'absent', label: '缺勤', color: attendanceBucketColors.absent, value: absent },
  ]
})

/**
 * R64：人员出勤数汇总 —— 中心是「标准总人数」，两片按标准人数分割。
 *
 * 缺勤取净缺口 `max(标准 − 到岗, 0)`，出勤为其余额；存在富余线体时多到岗的人头不计入出勤，
 * 保证「出勤 + 缺勤 = 标准总人数」恒等。
 */
const personnelAttendanceSegments = computed<AttendanceBucket[]>(() => {
  const required = attendanceSummary.value.required
  const actual = attendanceSummary.value.actual
  const absent = Math.max(required - actual, 0)
  const present = Math.max(required - absent, 0)
  return [
    { key: 'full', label: '出勤', color: attendanceBucketColors.full, value: present },
    { key: 'absent', label: '缺勤', color: attendanceBucketColors.absent, value: absent },
  ]
})

const filteredLineData = computed(() => {
  const base = lineDetailFilter.value === 'difference'
    ? scopedLineAttendanceData.value.filter((item) => item.difference !== 0)
    : scopedLineAttendanceData.value
  return base
})

const formatRate = (value: number): string => `${value.toFixed(1)}%`

const resolveLineDifferenceLevel = (item: LineAttendanceItem): LineDifferenceLevel => {
  if (item.difference > 0) return 'surplus'
  if (getLineStatus(item) === 'severe') return 'severe'
  if (item.difference < 0) return 'shortage'
  return 'full'
}

/**
 * R32：明细状态列只保留「满勤 / 缺勤」两类。
 * 满勤 = 原「满勤」+「人力富余」（到岗不缺人）；缺勤 = 原「缺员」+「严重缺员」。
 */
const resolveLineAttendanceStatus = (item: LineAttendanceItem): LineAttendanceStatus => {
  const level = resolveLineDifferenceLevel(item)
  return level === 'full' || level === 'surplus' ? 'full' : 'absent'
}

const lineAttendanceStatusLabel: Record<LineAttendanceStatus, string> = {
  full: '满勤',
  absent: '缺勤',
}

const getLineAttendanceStatusLabel = (item: LineAttendanceItem): string =>
  lineAttendanceStatusLabel[resolveLineAttendanceStatus(item)]

/** R33：横轴一屏展示的线体数；超过该数量才启用横向滚动。 */
const WORKFORCE_VISIBLE_LINE_COUNT = 16

/**
 * 人力堆叠分析的横向浏览口径（用户 2026-10-21）：
 *   「滚动条左右拖动时是将显示不全的图表柱图拖动出来，不是要做成范围滚动条，
 *     需要实现的效果类似 CSS `overflow: auto` 的那种滚动条，Y 轴需要始终保持在当前位置」。
 *
 * 与「线体看板」两块看板共用 `HorizontalScrollingChart`：
 *   · 全部线体一次画完、画布按 16 条/屏撑宽，拖动只是平移视口 `scrollLeft`；
 *   · Y 轴是左侧固定画布，滚动时刻度与轴名留在原位；
 *   · 导航只靠底部滚动条（拖动滑块 / 拖视口 / 滚轮 / 键盘）。
 *
 * 演进：旧实现是 ECharts `dataZoom` 滑块 + `workforceWindowStart` 改数据窗口（范围滚动条）→ 删除；
 * 中间版本保留了 R33 的 `‹ 1-16 / 20 ›` 翻页按钮（改为平移视口）→ 用户又要求去掉
 * （「人力堆叠分析图表底部的类似页码的控件需要去掉 滚动条下移 现在挡住 x 轴的 label 了」）。
 * 现在画布底部先让出一条 16px 的滚动条带，滑块落在画布**之外**，不会再压住旋转的线体名。
 */
const workforceLineCount = computed(() => scopedLineAttendanceData.value.length)
/** 一屏能放下的线体数（线体少于一屏时按实际条数）。 */
const workforceVisibleCount = computed(() => Math.min(WORKFORCE_VISIBLE_LINE_COUNT, workforceLineCount.value))
/** 线体超过一屏才需要横向浏览（决定底部滚动条带与滑块是否出现）。 */
const workforceScrollable = computed(() => workforceLineCount.value > WORKFORCE_VISIBLE_LINE_COUNT)

/**
 * 画布文字量测口径：与 ECharts/SVG 实际渲染用的字体保持一致，
 * 用来算「固定 Y 轴栏宽」与「旋转横轴标签的溢出留白」——旧实现靠 `grid.containLabel`
 * 自动让位，换成原生滚动后这两段空间必须由我们自己给准。
 */
const measureChartText = (text: string): number =>
  echarts.format.getTextRect(text, `${CHART_FONT_SIZE}px 'Microsoft YaHei', 'PingFang SC', sans-serif`).width

/** 横轴线体名旋转角度（与 `xAxis.axisLabel.rotate` 必须一致）。 */
const WORKFORCE_CATEGORY_LABEL_ROTATE = 35
/**
 * 画布底部为自绘滚动条让出的带高：滑块 10px + 6px 与旋转标签的间距。
 *
 * 为什么必须让出来：横轴线体名 `rotate: 35` 后几乎铺满了底部那段空间，
 * 滚动条若浮在画布上就会压住标签（用户 2026-10-21 反馈「现在挡住 x 轴的 label 了」）。
 * 这条带由外套组件的 `padding-bottom` 实现 —— 画布（含标签）在带上方，滑块在带里。
 * 不滚动时传 0：一屏放得下就没有滑块，不必白占 16px。
 */
const WORKFORCE_SCROLLBAR_BAND_PX = 16
const WORKFORCE_AXIS_NAME = '人数'

/**
 * R64：柱子宽度随窗口内线体数自适应。
 *
 * 背景：`business-dark` 预设会给每个 bar series 兜底 `barMaxWidth: 18`
 * （见 `dashboardTheme.ts` 的 `applyBusinessBarDefaults()`），而 ECharts 里
 * `barMaxWidth` 的优先级高于 `barWidth`（CSS 语义，见 `barGrid.js`）。
 * 于是线体很少、band 很宽时柱子仍被压在 18px —— 又细又空；线体多时 18px 才刚好。
 *
 * 这里按窗口内线体数给「band 百分比 + 像素上限」两级约束：线体少时放宽上限
 * （最多约 96px，避免一根柱子占满半个坐标轴），线体多时靠百分比自然收窄。
 */
const workforceBarLayout = computed(() => {
  // 现在全部线体一次画完，柱宽只跟「每屏能放多少条」有关（band 宽 = 一屏柱区 / 每屏条数）。
  const count = Math.max(workforceVisibleCount.value, 1)
  if (count <= 2) return { width: '20%', maxWidth: 96 }
  if (count <= 4) return { width: '28%', maxWidth: 96 }
  if (count <= 6) return { width: '38%', maxWidth: 88 }
  if (count <= 8) return { width: '46%', maxWidth: 80 }
  if (count <= 12) return { width: '52%', maxWidth: 64 }
  return { width: '58%', maxWidth: 56 }
})

/**
 * R64：环形图构造器 —— 两张图（线体出勤数汇总 / 人员出勤数汇总）共用同一套视觉，
 * 只换系列名与计数单位。
 *
 * 与旧版单图相比，这里**隐藏了外置标签**：两张图上下排列后每张只剩约一半高度，
 * 外置标签在窄列里容易贴到画布边缘；具体数值改由图下 `.status-list` 图例承载。
 */
const createAttendancePieOption = (
  seriesName: string,
  unit: string,
  segments: AttendanceBucket[],
): EChartsOptionType => ({
  backgroundColor: 'transparent',
  animationDuration: 360,
  tooltip: {
    trigger: 'item',
    confine: true,
    formatter: `${seriesName}: {c} ${unit}（{d}%）`,
    backgroundColor: chartRgba.cardBg,
    borderColor: chartRgba.cardBorder,
    textStyle: { color: chartColors.textLight, fontSize: 14 },
  },
  series: [
    {
      name: seriesName,
      type: 'pie',
      /**
       * 环尺寸。半径百分比相对 **min(容器宽,高)/2**。
       *
       * 演进（都是用户当天裁定）：
       * · 原稿 `['44%','66%']` → 实测直径 185px，横向留白 219px（见 memory 第四轮）；
       * · 「根据空间调大，留白给小」→ `['54%','94%']` → 372px（图例同时挪到右侧）；
       * · 「修改为现在的尺寸的 80%」→ **`['43%','75%']`**（等比缩到 0.8，环厚同比例变薄）。
       *
       * 实测直径 ≈297px（=372×0.8），内孔 ≈172px，仍容得下 44px 数字 + 22px 角标（宽 ≈110px）。
       * 注意 80% 是「直径」而不是「半径」：内外半径同步乘 0.8 才保持环的粗细比例不变。
       */
      radius: ['43%', '75%'],
      center: ['50%', '50%'],
      minAngle: 4,
      padAngle: 3,
      label: { show: false },
      labelLine: { show: false },
      itemStyle: {
        borderColor: chartColors.background,
        borderWidth: 3,
        borderRadius: 4,
      },
      emphasis: { scale: true, scaleSize: 4 },
      data: segments
        .filter((segment) => segment.value > 0)
        .map((segment) => ({
          value: segment.value,
          name: segment.label,
          itemStyle: { color: segment.color },
        })),
    },
  ],
})

const lineStatusPieOption = computed<EChartsOptionType>(() =>
  createAttendancePieOption('线体出勤', '条', lineAttendanceSegments.value),
)

const personnelStatusPieOption = computed<EChartsOptionType>(() =>
  createAttendancePieOption('人员出勤', '人', personnelAttendanceSegments.value),
)

const workforceStackOption = computed<EChartsOptionType>(() => {
  const data = scopedLineAttendanceData.value
  const names = data.map((item) => item.lineName)
  // 用户 2026-09-29：「柱状图…字体采用与表头字体一致大小」——用同一个常量喂轴标签 /
  // 轴名 / 柱顶数值 / 滑块文字，别在同一个图里再分档。
  const axisLabelStyle = { color: '#ffffff', fontSize: CHART_FONT_SIZE, fontWeight: 500 as const }
  // R64：柱宽按每屏线体数自适应（见 `workforceBarLayout`）。
  const barLayout = workforceBarLayout.value

  return {
    backgroundColor: 'transparent',
    // R32：本图不再注入共享主题的「暂无数据」占位图层（该开关只在系列全空时生效）。
    suppressEmptyGraphic: true,
    animationDuration: 360,
    animationDurationUpdate: 360,
    tooltip: {
      trigger: 'axis',
      confine: true,
      axisPointer: { type: 'shadow' },
      backgroundColor: chartRgba.cardBg,
      borderColor: chartRgba.cardBorder,
      textStyle: { color: chartColors.textLight, fontSize: 14 },
      formatter: (params: unknown) => {
        const items = Array.isArray(params) ? params : [params]
        const index = Number((items[0] as { dataIndex?: number })?.dataIndex ?? 0)
        const item = data[index]
        if (!item) return ''
        const shortage = Math.max(item.required - item.actual, 0)
        const surplus = Math.max(item.actual - item.required, 0)
        const status = shortage > 0 ? '出勤不达标' : surplus > 0 ? '富余到岗' : '出勤达标'
        return `${item.lineName}<br/>标准需求：${item.required} 人<br/>实际到岗：${item.actual} 人<br/>状态：${status}<br/>缺口：${shortage} 人<br/>富余：${surplus} 人<br/>出勤率：${formatRate(item.attendanceRate)}`
      },
    },
    /**
     * 横向滚动口径（用户 2026-10-21）：本 option 只描述「全部线体」的一整张画布。
     *
     * `grid` / `dataZoom` 都在这里**不再出现**：
     *   · 旧版 `dataZoom` 是范围滑块（锁 16 条的数据窗口）—— 删除；
     *   · 绘图区内边距改由 `HorizontalScrollingChart` 按量测结果统一给：
     *       top 42（轴名带）/ bottom = 旋转标签高度 + 底部滚动条带 / left = 旋转标签左溢出留白。
     *     （旧版用 `grid.containLabel: true` 让 ECharts 自动让位，原生滚动下没有这种自动让位，
     *      必须自己算，否则首条标签会被视口左边界裁掉。）
     */
    xAxis: {
      type: 'category',
      data: names,
      axisLine: { lineStyle: { color: chartRgba.axisLine } },
      axisTick: { show: false },
      axisLabel: { ...axisLabelStyle, rotate: 35, margin: 14 },
    },
    yAxis: {
      type: 'value',
      name: '人数',
      // 保留轴名与数值的避让位置；空态裁切通过 grid.left 处理。
      nameTextStyle: { color: '#ffffff', fontSize: CHART_FONT_SIZE, fontWeight: 600, align: 'right', padding: [0, 4, 0, 8] },
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: axisLabelStyle,
      splitLine: { lineStyle: { color: chartRgba.splitLine, type: 'dashed' } },
    },
    series: [
      {
        name: '出勤达标',
        type: 'bar',
        stack: 'workforce',
        barWidth: barLayout.width,
        barMaxWidth: barLayout.maxWidth,
        /**
         * 兜底：band 只有 ≈74px，若某条线人数到三位数（柱顶标签变 7 字）就会与邻柱标签相接。
         * `shiftY` 让 ECharts 把碰撞的标签上下错开——比 `hideOverlap` 好（不丢数值）。
         * 当前数据（5 字）不会触发。
         */
        labelLayout: { moveOverlap: 'shiftY' },
        itemStyle: { color: chartColors.success },
        data: data.map((item) => ({
          value: Math.min(item.actual, item.required),
          itemStyle: {
            color: item.difference < 0 ? chartColors.warning : chartColors.success,
            borderRadius: item.difference === 0 ? [4, 4, 0, 0] : [0, 0, 0, 0],
          },
          label: {
            show: item.difference === 0,
            position: 'top',
            color: chartColors.textPrimary,
            fontSize: CHART_FONT_SIZE,
            fontWeight: 700,
            formatter: `${item.actual}/${item.required}`,
          },
        })),
      },
      {
        name: '出勤不达标',
        type: 'bar',
        stack: 'workforce',
        barWidth: barLayout.width,
        barMaxWidth: barLayout.maxWidth,
        /**
         * 兜底：band 只有 ≈74px，若某条线人数到三位数（柱顶标签变 7 字）就会与邻柱标签相接。
         * `shiftY` 让 ECharts 把碰撞的标签上下错开——比 `hideOverlap` 好（不丢数值）。
         * 当前数据（5 字）不会触发。
         */
        labelLayout: { moveOverlap: 'shiftY' },
        itemStyle: { color: chartColors.danger },
        data: data.map((item) => ({
          value: Math.max(item.required - item.actual, 0),
          itemStyle: { color: chartColors.danger, borderRadius: [4, 4, 0, 0] },
          label: {
            show: item.difference < 0,
            position: 'top',
            /**
             * 用户 2026-10-23：「人力堆叠分析 柱图中未达标的值颜色需要改成红色 不要改目标值的颜色
             * 目标值保持当前的颜色就行」→ 柱顶这行是「实到/需求」，只把**未达标**的实到值染红，
             * `/需求`（目标值）保持原来的白色；柱子本身的颜色一个都不动
             * （下段仍是橙/绿，上段缺口仍是红）。
             *
             * 用 rich 分段：`{actual|18}{goal|/20}`。注意 **rich 段不继承外层 color/fontSize/fontWeight**，
             * 所以两段都要把字号字重写全，否则会掉回 ECharts 默认的 12px 常规体，
             * 跟另外两根柱子的柱顶数值大小对不上。
             */
            formatter: `{actual|${item.actual}}{goal|/${item.required}}`,
            rich: {
              actual: { color: chartColors.danger, fontSize: CHART_FONT_SIZE, fontWeight: 700 },
              goal: { color: chartColors.textPrimary, fontSize: CHART_FONT_SIZE, fontWeight: 700 },
            },
          },
        })),
      },
      {
        name: '富余到岗',
        type: 'bar',
        stack: 'workforce',
        barWidth: barLayout.width,
        barMaxWidth: barLayout.maxWidth,
        /**
         * 兜底：band 只有 ≈74px，若某条线人数到三位数（柱顶标签变 7 字）就会与邻柱标签相接。
         * `shiftY` 让 ECharts 把碰撞的标签上下错开——比 `hideOverlap` 好（不丢数值）。
         * 当前数据（5 字）不会触发。
         */
        labelLayout: { moveOverlap: 'shiftY' },
        itemStyle: { color: chartColors.accent, borderRadius: [4, 4, 0, 0] },
        data: data.map((item) => ({
          value: Math.max(item.actual - item.required, 0),
          label: {
            show: item.difference > 0,
            position: 'top',
            color: chartColors.textPrimary,
            fontSize: CHART_FONT_SIZE,
            fontWeight: 700,
            formatter: `${item.actual}/${item.required}`,
          },
        })),
      },
    ],
  }
})

/**
 * 人力堆叠分析的几何参数（喂给 `HorizontalScrollingChart`）。
 *
 * 为什么要在接入方算：外套组件只知道「视口宽 / 类目数 / 每屏类目数」，
 * 而「左侧固定 Y 轴栏要多宽」「旋转标签在画布左侧/底部要占多少」取决于**本图**的
 * 轴名、刻度文字与线体名文字宽度（22px 大字号），只有这里量得准。
 */
const workforceChartLayout = computed(() => {
  const option = workforceStackOption.value
  const series = Array.isArray(option.series) ? option.series : []
  const xAxis = Array.isArray(option.xAxis) ? option.xAxis[0] : option.xAxis
  const labels = (xAxis as { data?: unknown[] } | undefined)?.data ?? []
  const axisMaximum = resolveSeriesAxisMaximum(series)
  const labelSpace = resolveRotatedLabelSpace(labels, WORKFORCE_CATEGORY_LABEL_ROTATE, CHART_FONT_SIZE, measureChartText)
  return {
    axisWidth: resolveValueAxisColumnWidth(axisMaximum, WORKFORCE_AXIS_NAME, measureChartText),
    labelPad: resolveRotatedLabelPad(labels, WORKFORCE_CATEGORY_LABEL_ROTATE, measureChartText),
    // 底部只需要旋转标签这一段：滚动条带由外套组件的 padding-bottom 让，不占画布内边距。
    gridBottom: labelSpace,
  }
})

const handleDataUpdate = (data: {
  manufacturingDept?: string
  lineAttendanceData?: LineAttendanceItem[]
  sourceUpdatedAt?: string
}) => {
  if (data.manufacturingDept) manufacturingDept.value = data.manufacturingDept
  if (data.lineAttendanceData) lineAttendanceData.value = data.lineAttendanceData
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
}

onMounted(() => {
  if (!apiMode) {
    globalWSManager.subscribe('dashboard:key_personnel_attendance:data', handleDataUpdate)
    globalWSManager.send({
      type: 'subscribe',
      subscriptionKeys: ['dashboard:key_personnel_attendance:data'],
    })
  }
  void nextTick(resetDetailTableWrapLayout)
})

watch(filteredLineData, () => {
  void nextTick(resetDetailTableWrapLayout)
})

onUnmounted(() => {
  if (!apiMode) {
    globalWSManager.unsubscribe('dashboard:key_personnel_attendance:data', handleDataUpdate)
  }
})
</script>

<template>
  <div class="tech-dashboard dashboard-bg dashboard-bg-flat" data-ui-version="industrial-v3" data-dashboard-visual="attendance-analysis">
    <DashboardSnapshotStatusBanner
      v-if="apiDisplay.showBanner.value"
      :status="apiDisplay.status.value"
      :refresh-count="apiSnapshot.refreshCount.value"
      :warming-retry-count="apiSnapshot.warmingRetryCount.value"
      :last-updated-at="apiSnapshot.lastUpdatedAt.value"
      full-bleed
      @retry="apiDisplay.retryLoading" @cancel="apiDisplay.cancelLoading" @close="apiDisplay.closeLoading"
    />
    <div class="dashboard-container">
      <TechHeader height="88px" side-width="420px" right-width="560px" tech-title="线体人员出勤看板">
        <template #left>
          <div class="header-context">
            <IndustrialIcon name="factory" tone="muted" decorative />
            <span class="header-context__label">制造部</span>
            <strong>{{ manufacturingDept }}</strong>
          </div>
        </template>

        <template #title-leading>
          <IndustrialIcon name="attendance" :size="24" tone="info" decorative />
        </template>

        <template #right>
          <DashboardHeaderChrome
            :date-parts="dataLoadedDateParts"
            :time-label="dataLoadedTimeLabel"
            :loaded-at="loadedAtSource"
            :stale="dataLoadedStale"
            :stale-minutes="staleMinutesLabel"
            :show-exit-fullscreen="showExitFullscreen"
            @exit-fullscreen="exitToPortal"
          />
        </template>
      </TechHeader>

      <main class="main-content">
        <section class="summary-grid" aria-label="出勤总览">
          <article class="summary-card">
            <div class="summary-card__label">当前运营线体</div>
            <div class="summary-card__value">{{ totalLines }}<small>LNS</small></div>
            <div class="summary-card__note"><i aria-hidden="true" />所有生产线实时在线</div>
          </article>
          <article class="summary-card">
            <div class="summary-card__label">标准人力需求</div>
            <div class="summary-card__value">{{ attendanceSummary.required }}<small>PN</small></div>
            <div class="summary-card__note"><i aria-hidden="true" />峰值需求：{{ attendanceSummary.peakLine }}（{{ attendanceSummary.peakRequired }}人）</div>
          </article>
          <article class="summary-card">
            <div class="summary-card__label">实际到岗人员</div>
            <div class="summary-card__value">{{ attendanceSummary.actual }}<small>PN</small></div>
            <div class="summary-card__note"><i aria-hidden="true" />{{ attendanceSummary.shortageLines }}条线体存在人员缺口</div>
          </article>
          <article class="summary-card summary-card--rate">
            <div class="summary-card__label">综合出勤达成率</div>
            <div class="summary-card__value">{{ overallRate }}<small>%</small></div>
            <div class="summary-card__note"><i aria-hidden="true" />缺勤总人数：{{ attendanceSummary.shortage }}人</div>
          </article>
        </section>

        <article class="analysis-panel status-panel" aria-label="状态分布">
          <div class="status-panel__container">
            <div class="panel-heading">
              <div class="panel-heading__title">
                <span class="panel-heading__mark" aria-hidden="true" />
                <h2>状态分布</h2>
              </div>
            </div>

            <section class="status-block" data-status-block="lines" aria-label="线体出勤数汇总">
              <h3 class="status-block__title">线体出勤数汇总</h3>
              <div class="status-chart-wrap">
                <BaseChart :option="lineStatusPieOption" visual-preset="business-dark" class="status-chart" />
                <div class="status-chart-center" aria-hidden="true">
                  <strong>{{ totalLines }}</strong>
                  <span>线体总数</span>
                </div>
              </div>
              <div class="status-list" aria-label="线体出勤图例">
                <div v-for="segment in lineAttendanceSegments" :key="segment.key" class="status-item">
                  <i class="status-item__dot" :style="{ background: segment.color }" aria-hidden="true" />
                  <span>{{ segment.label }}</span>
                  <strong :style="{ color: segment.color }">{{ segment.value }}</strong>
                </div>
              </div>
            </section>

            <section class="status-block" data-status-block="personnel" aria-label="人员出勤数汇总">
              <h3 class="status-block__title">人员出勤数汇总</h3>
              <div class="status-chart-wrap">
                <BaseChart :option="personnelStatusPieOption" visual-preset="business-dark" class="status-chart" />
                <div class="status-chart-center" aria-hidden="true">
                  <strong>{{ attendanceSummary.required }}</strong>
                  <span>标准总人数</span>
                </div>
              </div>
              <div class="status-list" aria-label="人员出勤图例">
                <div v-for="segment in personnelAttendanceSegments" :key="segment.key" class="status-item">
                  <i class="status-item__dot" :style="{ background: segment.color }" aria-hidden="true" />
                  <span>{{ segment.label }}</span>
                  <strong :style="{ color: segment.color }">{{ segment.value }}</strong>
                </div>
              </div>
            </section>
          </div>
        </article>

        <article class="analysis-panel workforce-panel" aria-label="人力堆叠分析">
          <div class="workforce-panel__container">
            <div class="panel-heading">
              <div class="panel-heading__title">
                <span class="panel-heading__mark" aria-hidden="true" />
                <h2>人力堆叠分析</h2>
              </div>
              <div class="chart-legend" aria-label="图表图例">
                <span><i class="chart-legend__swatch is-met" />出勤达标</span>
                <span><i class="chart-legend__swatch is-gap" />出勤不达标</span>
                <span><i class="chart-legend__swatch is-surplus" />富余到岗</span>
              </div>
            </div>
            <div class="workforce-chart-wrap">
              <!-- 左侧固定 Y 轴 + 原生横向滚动视口 + 自绘滚动条（与线体看板同一个外壳）：
                   全部线体一次画完，拖动只把右边的柱图「拖出来」，Y 轴留在原位。 -->
              <HorizontalScrollingChart
                :option="workforceStackOption"
                :item-count="workforceLineCount"
                :visible-count="WORKFORCE_VISIBLE_LINE_COUNT"
                :axis-width="workforceChartLayout.axisWidth"
                :grid-top="42"
                :grid-bottom="workforceChartLayout.gridBottom"
                :grid-left="workforceChartLayout.labelPad"
                :trailing-inset="14"
                :scrollbar-band="workforceScrollable ? WORKFORCE_SCROLLBAR_BAND_PX : 0"
                visual-preset="business-dark"
                title="人力堆叠分析"
                item-unit="条线体"
                class="workforce-chart"
              />
            </div>
          </div>
        </article>

        <article class="analysis-panel detail-panel" aria-label="线体实时明细">
          <div class="detail-panel__container">
            <div class="detail-table-shell">
              <div class="panel-heading">
                <div class="panel-heading__title">
                  <span class="panel-heading__mark" aria-hidden="true" />
                  <h2>线体实时明细</h2>
                </div>
                <div class="filter-switch" role="group" aria-label="线体明细筛选">
                  <button type="button" :class="{ active: lineDetailFilter === 'all' }" @click="lineDetailFilter = 'all'">全部</button>
                  <button type="button" :class="{ active: lineDetailFilter === 'difference' }" @click="lineDetailFilter = 'difference'">仅差异</button>
                </div>
              </div>
              <div class="detail-table-header">
                <table class="detail-table" aria-hidden="true">
                  <thead>
                    <tr>
                      <th>线体名称</th>
                      <th>需求</th>
                      <th>实到</th>
                      <th>状态</th>
                      <th>出勤率</th>
                    </tr>
                  </thead>
                </table>
              </div>
              <div
                ref="detailTableWrapRef"
                class="detail-table-wrap"
                data-detail-row-snap="managed"
              >
                <table class="detail-table">
                  <thead class="detail-table__visually-hidden">
                    <tr>
                      <th>线体名称</th>
                      <th>需求</th>
                      <th>实到</th>
                      <th>状态</th>
                      <th>出勤率</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="item in filteredLineData" :key="item.lineName">
                      <td>{{ item.lineName }}</td>
                      <td>{{ item.required }}</td>
                      <td>{{ item.actual }}</td>
                      <td>
                        <span class="status-badge" :class="`is-${resolveLineAttendanceStatus(item)}`">{{ getLineAttendanceStatusLabel(item) }}</span>
                      </td>
                      <td :class="`rate-value is-${getLineStatus(item)}`">{{ formatRate(item.attendanceRate) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </article>
      </main>
    </div>
  </div>
</template>

<style scoped>
.tech-dashboard {
  --dash-font-title: 40px;
  --dash-font-header: 24px;
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.tech-dashboard :deep(.tech-title) {
  font-size: var(--dash-font-title) !important;
}

/**
 * 字号层级表（用户 2026-09-29：「各层级字体样式大小需进行一个统一」）。
 *
 * 同一层级的规则**必须是同一组字面量**（静态值 + chrome70 回退的 clamp 写在同一处），
 * 否则又会出现“看着差不多、量出来不一样”。当前分档：
 *
 * | 层级 | 元素 | 静态 / clamp |
 * |---|---|---|
 * | ① 区块标题 | `.summary-card__label`（当前运营线体…综合出勤达成率）、`.{status,workforce,detail}-panel .panel-heading h2`（状态分布 / 人力堆叠分析 / 线体实时明细） | `30px` / `clamp(22px, 3.1vh, 30px)`，`font-weight: 700` |
 * | ② 汇总块标题 | `.status-block__title`（线体出勤数汇总 / 人员出勤数汇总） | `22px` / `clamp(17px, 2.3vh, 22px)` |
 * | ③ 状态图例 | `.status-item` 标签（满勤/缺勤 · 出勤/缺勤）与 `.status-item strong` 对应值 | `26px` / `clamp(20px, 2.7vh, 26px)`，值 `30px` / `clamp(24px, 3.1vh, 30px)` |
 * | ④ 表格基准字号 | `.detail-panel .detail-table th/td`、`.status-badge`、`.rate-value`，以及图内 canvas 文字（见脚本里的 `CHART_FONT_SIZE`） | `22px` / `clamp(17px, 2.3vh, 22px)` |
 * | ⑤ 辅助字 / 控件 | `.status-chart-center span`（环形图圆心角标）、`.detail-panel .filter-switch button`（全部/仅差异） | `20px` / `clamp(16px, 2.1vh, 20px)` |
 *
 * 另有 KPI 数值 52 / 单位 22 / 说明 22、环形图圆心数字 38。
 *
 * 现场分辨率（2K / FHD）下 clamp 均取上限，即量到 30 / 22 / 26·30 / 22 / 20px。
 * 层级⑤ 是本看板的**下限**（用户 2026-09-29 追加「一起调大」）：板上不应再出现 < 20px 的文字。
 *
 * ── 为什么能调到这个尺寸（空间校核，视口 2560×1440）─────────────────
 *
 * 看板由 `ScreenLayout` 固定在 **2560×1440 设计画布**上渲染、再缩放到物理屏，
 * 所以“有无空间”只看这块画布。各处的余量：
 * · KPI 卡 625×333：标题 39 + 数值 52 + 说明 30 = 121 ≪ 304（内容高）；最长标题 7 字 × 30 = 210 ≪ 589。
 * · 明细表（容人 625，列宽 27/13/13/28/19%）：首列 169 容得下「线体名称」4×22+18=106；
 *   「出勤率」列 119 容得下「100.0%」≈66。
 * · 柱状图：固定 16 条线体时 band ≈ 74px，柱顶「12/12」22px ≈ 55px → 留 19px 空隙；
 *   横轴斜排 35° 的 5 字标签需 ≈ 46px，可用 ≈ 60px（`grid.bottom` 92 减滑块 32）。
 * · 三个面板标题行 48px：30px 标题（行高 36）不换行也不溢出（堆叠图标题+图例 ≈ 554 ≪ 1250）。
 */

/* 临时纯色背景预览：隐藏背景图、光晕与渐变，便于确认内容层级。 */
.tech-dashboard.dashboard-bg-flat {
  background: var(--primary-bg);
  background-image: none;
}

.dashboard-container {
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-sizing: border-box;
  background: transparent;
}

.header-context,
.header-meta {
  display: flex;
  align-items: center;
  min-width: 0;
}

.header-context {
  gap: 8px;
  color: var(--text-secondary);
  font-size: 22px;
}

.header-context__label {
  color: var(--text-muted);
}

.header-context strong {
  overflow: hidden;
  color: var(--text-primary);
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

:deep(.tech-title) {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--dash-font-title);
  line-height: 1.2;
  font-weight: 700;
  white-space: nowrap;
}

/**
 * R12（2026-09-24 用户裁定）：LOGO 统一到已过审的「01 贴片头_吸嘴看板」标准 160x32
 * （/brand-mark.svg 原始 285x57，恰 5:1），左对齐。
 *
 * 这里**刻意不挂 `reference-contract`**：那个开关除了把 LOGO 改成 160x32，还会用
 * `!important` 把标题锁到 40px/700/1.2/3px、并把 `.header-time` 从本看板的 24px 压到 16px
 * —— 那已超出 R12「统一 LOGO 位置与大小」的范围，会改动本看板已确认的顶栏排版。
 * 所以只按 FeederMaintenanceDashboard 的先例覆盖 LOGO 自身尺寸，位置沿用基类的
 * `object-position: left center` 与 `.header-left` 的 20px 左内边距（与其它看板一致）。
 */
:deep(.tech-header-brand) {
  /* #7：只覆盖尺寸来源（全局令牌），位置仍沿用基类的
     `object-position: left center` 与 `.header-left` 的 20px 左内边距。 */
  width: var(--brand-logo-width, 192px);
  height: var(--brand-logo-height, 38.4px);
  align-self: center;
}

.header-meta {
  justify-content: flex-end;
  gap: 16px;
  color: var(--text-secondary);
  font-size: 20px;
  white-space: nowrap;
}

.update-time {
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.main-content {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  /* 顶部 KPI 1/4 高，下方分析区 3/4 高 */
  grid-template-rows: minmax(0, 1fr) minmax(0, 3fr);
  gap: 12px;
  min-width: 0;
  min-height: 0;
}

.summary-grid {
  grid-column: 1 / -1;
  grid-row: 1;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  height: 100%;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  padding-bottom: 12px;
  padding-bottom: clamp(8px, 1.2vh, 12px);
  border-bottom: 1px solid color-mix(in srgb, var(--accent-cyan) 40%, var(--ui-divider));
  box-shadow: 0 1px 0 color-mix(in srgb, var(--accent-cyan) 12%, transparent);
}

.status-panel {
  grid-column: 1;
  grid-row: 2;
  height: 100%;
  min-height: 0;
}

.workforce-panel {
  grid-column: 2 / 4;
  grid-row: 2;
  height: 100%;
  min-height: 0;
}

.detail-panel {
  grid-column: 4;
  grid-row: 2;
  height: 100%;
  min-height: 0;
}

.detail-panel__container {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.detail-table-shell {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--ui-divider);
  border-radius: 8px;
  background: color-mix(in srgb, var(--ui-surface-1) 92%, #020913);
}

.workforce-panel__container {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.status-panel__container {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.summary-card {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 100%;
  min-width: 0;
  min-height: 0;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  padding: 16px 18px 12.96px;
  padding: clamp(10px, 1.6vh, 16px) clamp(12px, 1.4vw, 18px) clamp(8px, 1.2vh, 14px);
  overflow: hidden;
  border: 1px solid var(--ui-card-border);
  border-radius: 8px;
  background: var(--ui-surface-1);
  box-sizing: border-box;
}

.summary-card::before {
  position: absolute;
  top: -1px;
  left: 18px;
  width: 54px;
  height: 3px;
  border-radius: 0 0 2px 2px;
  background: var(--accent-cyan);
  content: '';
}

.summary-card--rate::before {
  background: var(--accent-orange);
}

.summary-card__label {
  color: #ffffff;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  font-size: 36px;
  /* 层级①：与面板标题 h2 同一组字面量（见文件头字号层级表）。 */
  font-size: clamp(24px, 3.6vh, 36px);
  line-height: 1.3;
  font-weight: 700;
}

.summary-card__value {
  display: flex;
  align-items: baseline;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  gap: 8px;
  gap: clamp(4px, 0.8vw, 8px);
  color: var(--text-primary);
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  font-size: 60px;
  font-size: clamp(38px, 6.2vh, 60px);
  line-height: 1;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.summary-card--rate .summary-card__value {
  color: var(--accent-orange);
}

.summary-card__value small {
  color: var(--text-secondary);
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  font-size: 24px;
  font-size: clamp(17px, 2.4vh, 24px);
  font-weight: 500;
}

.summary-card__note {
  display: flex;
  align-items: center;
  gap: 7px;
  overflow: hidden;
  color: #ffffff;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  font-size: 24px;
  font-size: clamp(18px, 2.4vh, 24px);
  line-height: 1.35;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.summary-card__note i {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent-cyan);
}

.analysis-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--ui-card-border);
  border-radius: 10px;
  background: var(--ui-surface-1);
}

.status-panel .panel-heading {
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  flex: 0 0 48px;
  flex: 0 0 clamp(34px, 5.5vh, 48px);
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  padding: 0 14px;
  padding: 0 clamp(10px, 1.2vw, 14px);
  border-bottom: 1px solid var(--ui-divider);
}

.workforce-panel .panel-heading {
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  flex: 0 0 48px;
  flex: 0 0 clamp(34px, 5.5vh, 48px);
  flex-wrap: wrap;
  align-content: center;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  padding: 0 14px;
  padding: 0 clamp(10px, 1.2vw, 14px);
  border-bottom: 1px solid var(--ui-divider);
}

.workforce-panel .panel-heading h2,
.status-panel .panel-heading h2,
.detail-panel .panel-heading h2 {
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  font-size: 36px;
  /* 层级①：与 `.summary-card__label` 同一组字面量。 */
  font-size: clamp(24px, 3.6vh, 36px);
  font-weight: 700;
  color: #ffffff;
}

.detail-panel .panel-heading {
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  flex: 0 0 48px;
  flex: 0 0 clamp(34px, 5.5vh, 48px);
  flex-wrap: wrap;
  align-content: center;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  gap: 8px;
  gap: clamp(4px, 0.8vw, 8px);
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  padding: 0 12px;
  padding: 0 clamp(8px, 1vw, 12px);
  border-bottom: 1px solid var(--ui-divider);
  background: color-mix(in srgb, var(--ui-surface-1) 96%, #020913);
}

.detail-panel .panel-heading__title {
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  gap: 10px;
  gap: clamp(6px, 0.8vw, 10px);
}

.detail-panel .panel-heading__mark {
  width: 3px;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  height: 18px;
  height: clamp(14px, 2.2vh, 18px);
}

.workforce-panel .chart-legend {
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  gap: 14px;
  gap: clamp(8px, 1.2vw, 14px);
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  /* 层级④：柱状图的图例也属于图内文字，与表头同号（14 → 18 → 22px）。 */
  font-size: 22px;
  font-size: clamp(17px, 2.3vh, 22px);
}

.panel-heading {
  display: flex;
  flex: 0 0 54px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
  padding: 0 16px;
  border-bottom: 1px solid var(--ui-divider);
}

.panel-heading__title {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.panel-heading__mark {
  flex: 0 0 auto;
  width: 4px;
  height: 22px;
  border-radius: 2px;
  background: var(--accent-cyan);
}

.panel-heading h2 {
  margin: 0;
  color: var(--text-primary);
  /* 层级①：被 `.status/.workforce/.detail-panel .panel-heading h2` 覆盖，这里同步同一组字面量。 */
  font-size: 36px;
  font-size: clamp(24px, 3.6vh, 36px);
  line-height: 1.2;
  font-weight: 700;
  white-space: nowrap;
}

/**
 * R64：状态分布改为上下两张环形图（线体 / 人员），每张各占一半高度。
 * 状态面板在 2560×1440 画布上是窄长列（约 625×992），横向再排队只会把环压得更小，故上下排列。
 *
 * ⚠️ 2026-09-29（用户「下方两个饼图可以根据空间调大，留白给小」）：块内改成 **标题在上、环与图例左右分栏**。
 * 原来「标题 / 环 / 图例」竖着排时，环只能拿到 623×329 里 **短边 329** 的半径基准 → 直径仅 185px，
 * 左右各空 219px。图例挪到右侧后环的可用区变成 ≈411×425 → 直径 ≈370px（+100%），
 * 而且把横向留白直接换成了图例（图例内部仍是「标签在左、数值贴右」，与原型一致的读法）。
 * 想回到「图例在下」的排法只需把 `grid-template-areas` 改回竖排（见 git 历史）。
 */
.status-block {
  display: grid;
  flex: 1 1 0;
  grid-template-columns: minmax(0, 1fr) 32%;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-areas:
    'title title'
    'chart legend';
  min-height: 0;
}

.status-block + .status-block {
  border-top: 1px solid var(--ui-divider);
}

.status-block__title {
  grid-area: title;
  flex: 0 0 auto;
  margin: 0;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  padding: 8px 14px 0;
  padding: clamp(5px, 1vh, 8px) clamp(10px, 1.4vw, 14px) 0;
  color: var(--text-secondary);
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  /* 层级②：用户 2026-09-29「线体出勤数汇总 / 人员出勤数汇总调大」15 → 22px（本轮再拉到与数值列协调）。 */
  font-size: 26px;
  font-size: clamp(19px, 2.6vh, 26px);
  line-height: 1.2;
  font-weight: 600;
}

.status-chart-wrap {
  grid-area: chart;
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  /* 上下内边距必须**对称**：`.status-chart-center` 用 50% 定位覆盖在环形图中心，
     只有 padding 上下相等时「覆盖层的 50%」才与「画布中心的 50%」重合（否则会差 (上-下)/2）。
     顺带把留白收小，给环让出高度（用户 2026-09-29「留白给小」）。 */
  padding: 10px 12px;
  padding: clamp(6px, 1vh, 10px) clamp(8px, 1.2vw, 12px);
  overflow: visible;
}

.status-chart,
.workforce-chart {
  width: 100%;
  height: 100%;
  min-height: 100%;
  min-width: 100%;
}

/**
 * 外套组件默认带 12px 底部外边距（线体看板用它跟下方表格留缝）；
 * 本面板用外层 `.workforce-chart-wrap` 的 padding 统一留白（翻页按钮已删），这里抵掉，
 * 否则滚动条下方会叠成 12 + padding 两段空白、还把绘图区白压矮一截。
 */
.workforce-chart-wrap > .workforce-chart {
  margin-bottom: 0;
}

.status-chart-center {
  position: absolute;
  top: 50%;
  left: 50%;
  display: flex;
  flex-direction: column;
  align-items: center;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.status-chart-center strong {
  color: var(--text-primary);
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  font-size: 44px;
  font-size: clamp(30px, 4.4vh, 44px);
  line-height: 1;
  font-weight: 800;
}

.status-chart-center span {
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  margin-top: 6px;
  margin-top: clamp(3px, 0.7vh, 6px);
  color: var(--text-secondary);
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  /* 层级⑤：圆心角标，随辅助字档提到 20px（容得下：环内孔 ≈ 166px，5 字 × 20 = 100）。 */
  font-size: 22px;
  font-size: clamp(17px, 2.2vh, 22px);
  white-space: nowrap;
}

.status-list {
  grid-area: legend;
  display: grid;
  align-self: center;
  flex: 0 0 auto;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  gap: 8px;
  gap: clamp(4px, 0.8vh, 8px);
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  padding: 4px 14px 12px;
  padding: clamp(2px, 0.6vh, 4px) clamp(10px, 1.4vw, 14px) clamp(8px, 1.2vh, 12px);
}

.status-item {
  display: grid;
  grid-template-columns: 10px minmax(0, 1fr) auto;
  align-items: center;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  gap: 10px;
  gap: clamp(6px, 0.9vw, 10px);
  color: var(--text-secondary);
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  /* 层级③：用户 2026-09-29「满勤缺勤、出勤缺勤字体…调大」（18 → 20 → 26px）。 */
  font-size: 30px;
  font-size: clamp(22px, 3vh, 30px);
  /* 行高收紧：默认 normal 下每行要 51px（34px 数值字的行盒），两行就吃掉 100px+，
     环只能缩。1.15 下仍不夹字（数字/汉字无下伸部），省下的高度全给环形图。 */
  line-height: 1.15;
}

.status-item > span {
  color: color-mix(in srgb, var(--text-secondary) 88%, var(--text-primary));
}

.status-item__dot {
  width: 10px;
  height: 10px;
  border-radius: 2px;
}

.status-item strong {
  color: var(--text-primary);
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  /* 层级③：与左侧标签一起放大（22 → 24 → 30px），两者同改才叫“与对应值字体一起调大”。 */
  font-size: 34px;
  font-size: clamp(26px, 3.4vh, 34px);
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

/**
 * R64：图例只保留两分类（满勤/缺勤 与 出勤/缺勤），
 * 旧的「缺勤线体」合计行（`.status-item--total`）随三分类一起移除。
 */

.chart-legend {
  display: flex;
  align-items: center;
  gap: 18px;
  color: var(--text-secondary);
  /* 层级④：被 `.workforce-panel .chart-legend` 覆盖，这里同步同一组字面量。 */
  font-size: 22px;
  font-size: clamp(17px, 2.3vh, 22px);
  white-space: nowrap;
}

.chart-legend span {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.chart-legend__swatch {
  width: 11px;
  height: 8px;
  border-radius: 2px;
}

.chart-legend__swatch.is-met {
  background: var(--accent-green);
}

.chart-legend__swatch.is-gap {
  background: var(--accent-red);
}

.chart-legend__swatch.is-surplus {
  background: var(--accent-cyan);
}

.workforce-chart-wrap {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  /**
   * 底部留一小段间距：页码按钮删除后滚动条落在画布下方那条带里
   * （外套组件的 padding-bottom 让出的滚动条带），若这里再是 0，滑块就贴着面板底边
   * —— 用户 2026-10-21 反馈「滚动条上移一点 现在太贴底部了」。
   *
   * 注意这条 padding 会压缩画布高度（绘图区随之变矮），所以只留一小段，别再加大。
   */
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  padding: 4px 8px 13px;
  padding: clamp(2px, 0.6vh, 4px) clamp(6px, 1vw, 8px) clamp(8px, 1.2vh, 16px);
}

.filter-switch {
  display: inline-flex;
  flex-shrink: 0;
  gap: 2px;
  padding: 2px;
  border-radius: 5px;
  background: var(--ui-surface-0);
}

.detail-panel .filter-switch button {
  min-width: 0;
  padding: 4px 8px;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  /* 层级⑤：明细面板的两个按钮，随辅助字档 12 → 16 → 22px。 */
  font-size: 22px;
  font-size: clamp(17px, 2.2vh, 22px);
}

.filter-switch button {
  min-width: 54px;
  padding: 5px 9px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  /* 层级⑤：与 `.detail-panel .filter-switch button` 同档（后者只多一层选择器，不能留旧值）。 */
  font-size: 22px;
  font-size: clamp(17px, 2.2vh, 22px);
}

.filter-switch button:hover {
  border-color: var(--ui-card-border);
  color: var(--text-primary);
  outline: none;
}

/* 单独一条：Chrome70 不认识 :focus-visible，与 hover 写在同一条选择器里会连带丢掉 hover 态。 */
.filter-switch button:focus-visible {
  border-color: var(--ui-card-border);
  color: var(--text-primary);
  outline: none;
}

.filter-switch button.active {
  border-color: var(--accent-blue);
  background: var(--accent-blue);
  color: var(--text-primary);
}

.detail-table-header {
  flex: 0 0 auto;
  min-width: 0;
  overflow: hidden;
  border-bottom: 1px solid var(--ui-divider);
  background: #03142b;
}

.detail-table-wrap {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  padding: 0 6px 6px;
  padding: 0 clamp(4px, 0.6vw, 6px) clamp(4px, 0.8vh, 6px);
  background: color-mix(in srgb, var(--ui-surface-1) 88%, #020913);
}

.detail-panel .detail-table th,
.detail-panel .detail-table td {
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  padding: 11px 9px;
  padding: clamp(7px, 1.2vh, 11px) clamp(5px, 0.7vw, 9px);
}

.detail-panel .detail-table th {
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  /* 层级④：明细表头就是全板表格基准字号（22px），图内 canvas 文字也对齐到这里。 */
  font-size: 22px;
  font-size: clamp(17px, 2.3vh, 22px);
  color: #ffffff;
  background: #03142b;
}
.detail-table-header .detail-table th {
  border-bottom: none;
}

.detail-panel .detail-table td {
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  /* 层级④：用户 2026-09-29「线体实时明细字体采用与表头字体一致大小」——跟着表头一起长（20 → 18 → 22）。 */
  font-size: 22px;
  font-size: clamp(17px, 2.3vh, 22px);
  color: #ffffff;
  /* 兜底：22px 下首列可放约 9 个西文字符；万一后端给了更长的线体名，
     宁可省略号截断，也不要 `nowrap` 把文字溢出到相邻列上（2026-09-29 调大字号时发现）。 */
  overflow: hidden;
  text-overflow: ellipsis;
}

.detail-panel .status-badge {
  padding: 4px 8px;
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  /* 层级④：状态列胶囊也在明细表内，随表体对齐表头（16 → 18 → 22px）。 */
  font-size: 22px;
  font-size: clamp(17px, 2.3vh, 22px);
}

.detail-panel .rate-value {
  /* chrome70 回退（静态值，按参考视口 1920×1080 求值） */
  /* 层级④：出勤率就是表内的 <td>（`.rate-value` 挂在 td 上），字号由上面那条 td 规则决定；
     这条历史规则原先写 19px 但被 (0,2,1) 的 td 规则盖掉（实测渲染 20px），这里对齐成同一组字面量，
     免得下一个人以为改这里能生效。 */
  font-size: 22px;
  font-size: clamp(17px, 2.3vh, 22px);
}

.detail-panel .detail-table-wrap {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  height: auto !important;
  max-height: none !important;
}

.detail-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

.detail-table th,
.detail-table td {
  padding: 9px 10px;
  border-bottom: 1px solid var(--ui-divider);
  text-align: left;
  white-space: nowrap;
}

.detail-table th {
  color: var(--text-secondary);
  /* 层级④：明细面板已被 `.detail-panel .detail-table th` 覆盖，这里同步同一组字面量。 */
  font-size: 22px;
  font-size: clamp(17px, 2.3vh, 22px);
  font-weight: 600;
  background: #03142b;
}

.detail-table__visually-hidden tr {
  height: 0;
  line-height: 0;
}

.detail-table__visually-hidden th {
  height: 0;
  padding: 0;
  border: none;
  visibility: hidden;
  overflow: hidden;
}

.detail-table td {
  color: var(--text-primary);
  /* 层级④：同上，与 `.detail-panel .detail-table td` 同一组字面量。 */
  font-size: 22px;
  font-size: clamp(17px, 2.3vh, 22px);
  font-variant-numeric: tabular-nums;
}

.detail-table tbody tr:nth-child(even) {
  background: color-mix(in srgb, var(--ui-surface-2) 32%, transparent);
}

.detail-table tbody tr:hover {
  background: color-mix(in srgb, var(--accent-cyan) 8%, var(--ui-surface-1));
}

/**
 * 列宽：字号从 18 调到 22 后，首列（线体名称）需要更多空间，而「状态」列只放
 * 「满勤/缺勤」两个字（22px 胶囊 ≈ 68px），原 28% 严重过量。故重新分配：
 * 线体名称 27→34%、需求/实到 13→12%、状态 28→24%、出勤率 19→18%（合计 100%）。
 */
.detail-table th:first-child,
.detail-table td:first-child {
  width: 34%;
}

.detail-table th:nth-child(2),
.detail-table td:nth-child(2),
.detail-table th:nth-child(3),
.detail-table td:nth-child(3) {
  width: 12%;
}

.detail-table th:nth-child(4),
.detail-table td:nth-child(4) {
  width: 24%;
}

.detail-table th:last-child,
.detail-table td:last-child {
  width: 18%;
}

.status-badge {
  display: inline-flex;
  max-width: 100%;
  padding: 3px 8px;
  overflow: hidden;
  border: 1px solid currentColor;
  border-radius: 999px;
  color: var(--text-secondary);
  /* 层级④：明细面板已被 `.detail-panel .status-badge` 覆盖，这里同步同一组字面量。 */
  font-size: 22px;
  font-size: clamp(17px, 2.3vh, 22px);
  line-height: 1.1;
  text-overflow: ellipsis;
}

.status-badge.is-full,
.rate-value.is-full {
  color: var(--accent-green);
}

.rate-value.is-shortage {
  color: var(--accent-orange);
}

.rate-value.is-severe {
  color: var(--accent-red);
}

/* R32：状态列只剩两类，缺勤统一用告警红；出勤率列仍保留原有三级语义色。 */
.status-badge.is-absent {
  color: var(--accent-red);
}

.rate-value {
  font-weight: 800;
}

.detail-table-wrap::-webkit-scrollbar {
  width: 6px;
}

.detail-table-wrap::-webkit-scrollbar-track {
  background: var(--ui-surface-0);
}

.detail-table-wrap::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: color-mix(in srgb, var(--accent-blue) 48%, transparent);
}
</style>
