<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { SmtA6Region } from '@/types/smtProduction'
import { useTableBodyScrollbarGutter } from '@/composables/useTableBodyScrollbarGutter'

const props = defineProps<{
  data: SmtA6Region
  minRows?: number
  twoLinePositionNames?: boolean
}>()

/**
 * 0929「线体看板-通用」#1（用户明确指认的表）：
 * **站位 / 投入数 / WIP** 这张表（即 A6 的 WIP 变体）数据超出时自动滚动。
 * A6 的 STAFF 变体（岗位名称 / 实际出勤 / 标准人力）不做自动滚动。
 */
const isStationWip = computed(() => props.data.variant !== 'STAFF')

const emptyRowCount = computed(() => Math.max(0, (props.minRows ?? 0) - props.data.rows.length))

/**
 * 自动滚动速度：约 20 布局像素/秒 —— 现场实测「不太快也不太慢」的量级
 * （一行 32px 约 1.6s 走完；30 行表约 48s 一轮）。
 */
const AUTO_SCROLL_PX_PER_SEC = 20
/** 到底/回顶的停留时间，避免来回抖动。 */
const AUTO_SCROLL_HOLD_MS = 1500
/** 用户交互后暂停时长。 */
const AUTO_SCROLL_RESUME_MS = 3000

const viewport = ref<HTMLElement | null>(null)
const scrollbarGutter = useTableBodyScrollbarGutter(viewport)
const overflowing = ref(false)
const paused = ref(false)

let rafId = 0
let lastTs = 0
let direction: 1 | -1 = 1
let holdUntil = 0
let resizeObserver: ResizeObserver | undefined

function measure() {
  const element = viewport.value
  if (!element) {
    overflowing.value = false
    return
  }
  const hasOverflow = element.scrollHeight > element.clientHeight + 1
  overflowing.value = isStationWip.value && hasOverflow
  if (!hasOverflow) {
    element.scrollTop = 0
    direction = 1
  }
}

function frame(timestamp: number) {
  rafId = window.requestAnimationFrame(frame)
  const element = viewport.value
  if (!element || !overflowing.value) {
    lastTs = timestamp
    return
  }
  if (paused.value || timestamp < holdUntil) {
    lastTs = timestamp
    return
  }
  const elapsed = lastTs > 0 ? (timestamp - lastTs) / 1000 : 0
  lastTs = timestamp
  const max = element.scrollHeight - element.clientHeight
  if (max <= 0) return
  if (direction === 1) {
    const next = element.scrollTop + elapsed * AUTO_SCROLL_PX_PER_SEC
    if (next >= max) {
      element.scrollTop = max
      direction = -1
      holdUntil = timestamp + AUTO_SCROLL_HOLD_MS
    } else {
      element.scrollTop = next
    }
  } else {
    // 回顶略快，避免占用过多一轮时间。
    const next = element.scrollTop - elapsed * AUTO_SCROLL_PX_PER_SEC * 3
    if (next <= 0) {
      element.scrollTop = 0
      direction = 1
      holdUntil = timestamp + AUTO_SCROLL_HOLD_MS
    } else {
      element.scrollTop = next
    }
  }
}

/** 用户操作时暂停自动滚动，操作结束后延时恢复（不与用户抢滚动条）。 */
function pauseForInteraction() {
  paused.value = true
  holdUntil = performance.now() + AUTO_SCROLL_RESUME_MS
}
function resumeAfterInteraction() {
  paused.value = false
  lastTs = 0
}

onMounted(async () => {
  await nextTick()
  measure()
  if (typeof ResizeObserver !== 'undefined' && viewport.value) {
    resizeObserver = new ResizeObserver(() => measure())
    resizeObserver.observe(viewport.value)
  }
  rafId = window.requestAnimationFrame(frame)
})

onBeforeUnmount(() => {
  window.cancelAnimationFrame(rafId)
  resizeObserver?.disconnect()
  resizeObserver = undefined
})

watch(
  () => props.data,
  async () => {
    await nextTick()
    measure()
  },
)

/**
 * 0929「线体看板-HMI」#3：实际出勤 < 标准人力时，该单元格标红。
 * 无值时保持默认色（不因缺数据误报）。仅 STAFF 变体有这两列。
 */
function isBelowStandard(row: { actualAttendance?: number; standardHeadcount?: number }): boolean {
  const actual = typeof row.actualAttendance === 'number' ? row.actualAttendance : null
  const standard = typeof row.standardHeadcount === 'number' ? row.standardHeadcount : null
  return actual !== null && standard !== null && actual < standard
}
</script>

<template>
  <section
    class="a6-region-panel"
    data-region="a6"
    :data-variant="data.variant"
    :data-renderer="data.variant === 'STAFF' ? 'StaffDetailPanel' : 'WipRealtimePanel'"
  >
    <div
      class="a6-region-viewport"
      data-detail-row-snap="managed"
      @pointerenter="pauseForInteraction"
      @pointerdown="pauseForInteraction"
      @pointerleave="resumeAfterInteraction"
      @wheel="pauseForInteraction"
      @focusin="pauseForInteraction"
      @focusout="resumeAfterInteraction"
    >
      <table v-if="data.variant === 'STAFF'" class="a6-region-table" :style="{ '--table-body-scrollbar-width': `${scrollbarGutter}px` }">
        <thead>
          <tr>
            <th>岗位名称</th>
            <th>实际出勤</th>
            <th>标准人力</th>
          </tr>
        </thead>
        <tbody ref="viewport" class="a6-region-body" data-detail-row-snap="managed" :class="{ 'is-auto-scroll': isStationWip && overflowing }">
          <tr v-for="row in data.rows" :key="row.positionName">
            <td :title="row.positionName">
              <span class="a6-position-name" :class="{ 'is-two-line': twoLinePositionNames }">{{ row.positionName }}</span>
            </td>
            <!-- 0929「线体看板-HMI」#3：实际出勤 < 标准人力时，实际出勤数字标红。 -->
            <td :class="{ 'is-below-standard': isBelowStandard(row) }">{{ row.actualAttendance }}</td>
            <td>{{ row.standardHeadcount }}</td>
          </tr>
        </tbody>
      </table>

      <table v-else class="a6-region-table" :style="{ '--table-body-scrollbar-width': `${scrollbarGutter}px` }">
        <thead>
          <tr>
            <th>站位</th>
            <th>投入数</th>
            <th>WIP</th>
          </tr>
        </thead>
        <tbody ref="viewport" class="a6-region-body" data-detail-row-snap="managed" :class="{ 'is-auto-scroll': isStationWip && overflowing }">
          <tr v-for="row in data.rows" :key="row.station">
            <!-- #18：站位名同理，完整名称走 title -->
            <td :title="row.station">{{ row.station }}</td>
            <td>{{ row.input }}</td>
            <td>{{ row.wip }}</td>
          </tr>
          <tr v-for="index in emptyRowCount" :key="`empty-${index}`" aria-hidden="true">
            <td v-for="column in 3" :key="column"></td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.a6-region-panel {
  width: 100%;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.a6-region-viewport {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: hidden;
}

.a6-region-body {
  display: block;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-color: #0877ab #051a2e;
  scrollbar-width: thin;
}
.a6-region-body::-webkit-scrollbar {
  width: 6px;
}
.a6-region-body::-webkit-scrollbar-track {
  background: #051a2e;
}
.a6-region-body::-webkit-scrollbar-thumb {
  background: #0877ab;
  border-radius: 3px;
}

/* 自动滚动时隐藏滚动条：滚动由脚本驱动，滚动条只会暴露「被程序接管」的观感。
   Chrome 70 支持 ::-webkit-scrollbar，无需 scrollbar-width 之外的降级。 */
.a6-region-body.is-auto-scroll {
  scrollbar-width: none;
}
.a6-region-body.is-auto-scroll::-webkit-scrollbar {
  width: 0;
  height: 0;
}

.a6-region-viewport thead th {
  position: static;
  background: #093259 !important;
}

.a6-region-table {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  border-collapse: collapse;
  table-layout: fixed;
}
.a6-region-table thead {
  display: table;
  flex: 0 0 auto;
  width: calc(100% - var(--table-body-scrollbar-width, 0px));
  table-layout: fixed;
}
.a6-region-table tbody {
  flex: 1;
}
.a6-region-table tbody tr {
  display: table;
  width: 100%;
  table-layout: fixed;
}

/* 2026-11-05「线体看板-HMI」：单元格改用**最小高度**而不是固定高度。
   固定 `height` 会把岗位名称两行的行撑不上去（多出来的字被吃掉），单行时又白白占满整格；
   改成 `min-height` 后：单行 = 最小高度（紧凑），两行 = 内容自己把行撑高，正好放下两行。 */
th,
td {
  min-height: 32px;
  padding: 0 8px;
  box-sizing: border-box;
  width: calc(100% / 3);
  border: 1px solid rgba(18, 92, 141, 0.6);
  color: #e8f0fa;
  font-size: 15px;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

th {
  color: #cbdbea;
  background: rgba(9, 50, 89, 0.58);
  font-weight: 600;
}

td.is-below-standard {
  color: #ff3f37;
  font-weight: 700;
}

/* HMI 岗位名称最多两行；使用内层元素覆盖单元格继承的 nowrap，全文保留在 td.title。 */
.a6-position-name.is-two-line {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  max-height: 2.5em;
  overflow: hidden;
  line-height: 1.25;
  white-space: normal;
  overflow-wrap: break-word;
}
</style>
