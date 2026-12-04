<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import { useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import { mapHmiTimelyRate } from '@/api/kbn13HmiTimelyRateMapping'

export type TimelyRateBoardMode = 'exit' | 'repair'

const props = defineProps<{
    mode: TimelyRateBoardMode
    /** KBN-13 同一路由快照的 timelyRate；缺失时明确显示空态。 */
    timelyRate?: unknown | null
    sourceUpdatedAt?: string | null
  }>()

const isRepairBoard = computed(() => props.mode === 'repair')
const boardTitle = computed(() => (isRepairBoard.value ? '12H维修及时率报表' : '及时退机率'))
const rowLabel = computed(() => (isRepairBoard.value ? '项目' : '线别'))
const display = computed(() => mapHmiTimelyRate(props.timelyRate, props.mode))
const days = computed(() => display.value?.days ?? [])
const rows = computed(() => display.value?.rows ?? [])
const tableWrapperRef = ref<HTMLElement | null>(null)

/** 两张及时率报表均以 20 个完整数据行为一个可视页。 */
const VISIBLE_DATA_ROWS = 20
/**
 * 表头高度是**视觉契约**，不是「自适应行」。
 *
 * 旧实现把 `header.getBoundingClientRect().height`（**屏幕像素**）写回 `--timely-rate-header-height`
 * （**布局像素**），在 `transform: scale()` 的 2K 画布上会形成自反馈：每轮测量都变小一点，
 * 最终收敛到行内文字高度——实测 2k=34px / fhd=16px / wxga=12px / hd=12px，表头随分辨率塔陷，
 * 且 `scroll-padding-top` 跟着错，吸附后的首行会滑到表头下。
 * 同源先例（已踩过同样的坑）：`src/composables/useTechTableRowSnap.ts` 的 `setFixedHeaderHeight()`。
 */
const TIMELY_RATE_HEADER_HEIGHT = 34
let tableResizeObserver: ResizeObserver | null = null
let tableLayoutFrame: number | null = null

function syncTableViewportRows() {
  const wrapper = tableWrapperRef.value
  if (!wrapper) return

  // 只用布局像素：clientHeight / offsetHeight 不受画布 scale 影响，四档量到同一个值。
  // 行高不再写回表头高度，避免「测量 → 写回 → 再测量」的自反馈。
  // clientHeight 已扣除横向滚动条；向下取整让余量留在底部，避免第 21 行露出半截。
  const availableBodyHeight = Math.max(VISIBLE_DATA_ROWS, wrapper.clientHeight - TIMELY_RATE_HEADER_HEIGHT)
  const rowHeight = Math.max(1, Math.floor(availableBodyHeight / VISIBLE_DATA_ROWS))

  wrapper.style.setProperty('--timely-rate-header-height', `${TIMELY_RATE_HEADER_HEIGHT}px`)
  wrapper.style.setProperty('--timely-rate-row-height', `${rowHeight}px`)
}

function scheduleTableViewportRows() {
  if (typeof window === 'undefined') return
  if (tableLayoutFrame !== null) window.cancelAnimationFrame(tableLayoutFrame)
  tableLayoutFrame = window.requestAnimationFrame(() => {
    tableLayoutFrame = null
    syncTableViewportRows()
  })
}

const dataLoadedAt = ref<string | null>(null)
const {
  showExitFullscreen,
  exitToPortal,
  loadedAtSource,
  dataLoadedDateParts,
  dataLoadedTimeLabel,
  dataLoadedStale,
  staleMinutesLabel,
} = useDashboardHeaderChrome({
  apiMode: false,
  localLoadedAt: dataLoadedAt,
})

watch(
  () => props.sourceUpdatedAt,
  (value) => {
    dataLoadedAt.value = typeof value === 'string' && value.trim() ? value.trim() : null
  },
  { immediate: true },
)

watch([days, rows], () => {
  void nextTick(scheduleTableViewportRows)
}, { flush: 'post' })

onMounted(() => {
  if (!tableWrapperRef.value) return
  tableResizeObserver = new ResizeObserver(scheduleTableViewportRows)
  tableResizeObserver.observe(tableWrapperRef.value)
  scheduleTableViewportRows()
})

onUnmounted(() => {
  tableResizeObserver?.disconnect()
  tableResizeObserver = null
  if (tableLayoutFrame !== null) window.cancelAnimationFrame(tableLayoutFrame)
  tableLayoutFrame = null
})

/*
 * 维修及时率（is-repair）原本有一套按「有值日 / 无值日」计算的列宽
 * （repairDayColumnWidths），但它的 inline width 一直被
 * `.timely-rate-board.is-repair .timely-rate-table col { width: auto !important }`
 * 压住，从未生效，属于死代码，已删除。
 *
 * 该样式效果现在由 CSS 直接达成，且与原型一致（维修及时率.jpg：有值日宽、NA 日窄）：
 *   .is-repair .timely-rate-table { width: max-content; table-layout: auto }
 *   .is-repair th, .is-repair td { min-width: max-content }
 * 列宽按内容自适应，表体按需横向滚动，任何分辨率下都不会截断。
 */
</script>

<template>
  <div class="timely-rate-board dashboard-bg" :class="`is-${props.mode}`" :aria-label="boardTitle">
    <TechHeader height="88px" right-width="320px" :tech-title="boardTitle" reference-contract>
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

    <!--
      `data-detail-row-snap="managed"` 必须用这个属性名（全局 useDetailTableRowSnapAll 读的是
      `dataset.detailRowSnap`）。曾错写成 `data-row-snap`（全仓库无人读取）→ 本容器（在
      `DETAIL_TABLE_SCROLL_CONTAINER_SELECTORS` 里）被全局接管：内联 height/maxHeight 被改写、
      并挂上滚动结束后强制吸附，与组件自己的 `--timely-rate-row-height` 互相触发。
    -->
    <div ref="tableWrapperRef" class="timely-rate-table-wrap" data-detail-row-snap="managed">
      <table class="timely-rate-table">
        <colgroup>
          <col class="timely-rate-name" />
          <col class="timely-rate-summary" />
          <col v-for="day in days" :key="day" class="timely-rate-day" />
        </colgroup>
        <thead>
          <tr>
            <th>{{ rowLabel }}</th>
            <th>{{ display?.monthSummary ?? '月汇总' }}</th>
            <th v-for="day in days" :key="day">{{ day }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.name">
            <td>{{ row.name }}</td>
            <td>{{ row.summary }}</td>
            <td v-for="(value, index) in row.days" :key="`${row.name}-${days[index]}`">{{ value }}</td>
          </tr>
          <tr v-if="rows.length === 0" class="timely-rate-empty-row">
            <td :colspan="days.length + 2">当前范围暂无及时率快照</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.timely-rate-board {
  --timely-header: #cc787a;
  --timely-grid: rgba(117, 141, 174, 0.34);
  --timely-cell: rgba(4, 13, 31, 0.56);
  --timely-text: #f4f6fb;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: var(--timely-text);
  font-family: Arial, 'Microsoft YaHei', 'PingFang SC', sans-serif;
  font-variant-numeric: tabular-nums;
}

.timely-rate-table-wrap {
  width: 100%;
  height: calc(100% - 70px);
  overflow: auto;
  scroll-snap-type: y mandatory;
  scroll-padding-top: var(--timely-rate-header-height, 34px);
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: rgba(4, 196, 231, 0.5) transparent;
}

.timely-rate-table {
  width: 100%;
  min-width: 1100px;
  height: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  border: 1px solid var(--timely-grid);
  background: transparent;
}

.timely-rate-table col.timely-rate-name {
  width: 6.35%;
}

.timely-rate-table col.timely-rate-summary {
  width: 7.9%;
}

.timely-rate-table col.timely-rate-day {
  width: 2.766%;
}

.timely-rate-board.is-repair .timely-rate-table col.timely-rate-name {
  width: 26%;
}

.timely-rate-board.is-repair .timely-rate-table col.timely-rate-summary {
  width: 4%;
}

.timely-rate-table th,
.timely-rate-table td {
  box-sizing: border-box;
  overflow: hidden;
  border: 1px solid var(--timely-grid);
  text-align: center;
  text-overflow: clip;
  white-space: nowrap;
}

.timely-rate-table th {
  position: sticky;
  top: 0;
  z-index: 2;
  height: var(--timely-rate-header-height, 34px);
  padding: 0 2px;
  color: #fff;
  background: var(--timely-header);
  font-size: clamp(18px, 0.78vw, 20px);
  font-weight: 700;
  line-height: 1;
}

.timely-rate-table td {
  height: var(--timely-rate-row-height, 33px);
  padding: 0 2px;
  color: var(--timely-text);
  background: var(--timely-cell);
  font-size: clamp(20px, 0.72vw, 24px);
  font-weight: 400;
  line-height: 1;
}

/* 日期列按当月天数最多 31 列：1280 宽下单列约 35px，
   字号需随之收敛，否则 33.33% / 96.88% 这类日值会被裁切。 */
/* .timely-rate-board:not(.is-repair) .timely-rate-table td:nth-child(n + 3) {
  padding-right: 1px;
  padding-left: 1px;
  font-size: clamp(9px, 0.72vw, 15px);
} */

.timely-rate-table tbody tr:nth-child(even) td {
  background: rgba(10, 27, 61, 0.36);
}

.timely-rate-table tbody tr:not(.timely-rate-empty-row) {
  scroll-snap-align: start;
  scroll-snap-stop: always;
}

.timely-rate-table td:first-child,
.timely-rate-table td:nth-child(2) {
  font-weight: 600;
}

.timely-rate-empty-row td {
  color: rgba(255, 255, 255, 0.72);
  font-size: 18px;
}

.timely-rate-board.is-repair .timely-rate-table-wrap {
  overflow: auto;
}

.timely-rate-board.is-repair .timely-rate-table {
  width: max-content;
  min-width: 100%;
  table-layout: auto;
}

.timely-rate-board.is-repair .timely-rate-table col {
  width: auto !important;
}

.timely-rate-board.is-repair .timely-rate-table th,
.timely-rate-board.is-repair .timely-rate-table td {
  min-width: max-content;
  padding-right: 10px;
  padding-left: 10px;
}

.timely-rate-board.is-repair .timely-rate-table tbody tr:last-child td {
  font-weight: 700;
}

</style>
