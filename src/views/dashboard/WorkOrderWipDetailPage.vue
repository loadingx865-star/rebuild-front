<script setup lang="ts">
/**
 * 工单WIP明细（独立页面）。
 *
 * 2026-11-05 用户要求：
 *   1. 「工单WIP明细表格，更改为点击跳转新页面展示」——原来是看板上的浮层弹窗，
 *      现在点「工单WIP」数字跳到本页（独立路由），看板本身不再被遮罩；
 *   2. 「工单WIP明细表格右上角添加导出功能」——表格右上角「导出 Excel」；
 *   3. 「右上角返回按钮需要去掉」——本页从看板以**浏览器新窗口**打开，看完直接关标签页即可，
 *      所以顶栏不再放「返回」。
 *
 * 页面只依赖 URL：从看板点进来时带 `moCode`（工单号）、`line`（产线，仅展示），
 * 其余 query 与看板同一套筛选（base/department/workshop/processSection/bigsscode/SSCODE…），
 * 用与看板**同一条路由解析链**换成 routeId 再查明细。这样刷新页面、直接粘 URL 都能用。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import { useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import {
  fetchHmiWorkOrderWipDetail,
  resolveHmiWorkOrderWipDetailRouteId,
  type HmiWorkOrderWipDetailRow,
} from '@/api/kbn13HmiWorkOrderWipDetail'
import {
  WORK_ORDER_WIP_DETAIL_COLUMNS,
  exportWorkOrderWipDetail,
  workOrderWipDetailCellValue,
} from '@/utils/workOrderWipDetailExport'

/**
 * 本页自用的 query 键，拼「看板筛选」时要排除，避免污染路由解析。
 * `backPath` 已随「返回」按钮一起下线，这里仍排除它：旧链接里可能还带着，
 * 不能让一个没人读的参数混进看板筛选、影响 routeId 解析。
 */
const PAGE_ONLY_QUERY_KEYS = new Set(['moCode', 'line', 'backPath'])

const route = useRoute()

function queryText(value: unknown): string {
  if (Array.isArray(value)) return String(value[0] ?? '').trim()
  return String(value ?? '').trim()
}

const moCode = computed(() => queryText(route.query.moCode))
const lineCode = computed(() => queryText(route.query.line))

/** 与看板同一套筛选参数（去掉本页自用键）。 */
const boardFilters = computed(() => {
  const source = Object.fromEntries(
    Object.entries(route.query).filter(([key]) => !PAGE_ONLY_QUERY_KEYS.has(key)),
  )
  return buildDashboardQuery(source)
})

const pageTitle = computed(() => '工单WIP明细')
const subtitle = computed(() => {
  const parts = [moCode.value]
  if (lineCode.value) parts.push(lineCode.value)
  return parts.filter(Boolean).join(' · ')
})

const loading = ref(true)
const loadError = ref('')
const rows = ref<HmiWorkOrderWipDetailRow[]>([])
const exporting = ref(false)
const exportHint = ref('')
let requestToken = 0

/**
 * 本页自己的「数据加载时间」。
 * 2026-11-05 用户要求「工单wip明细顶部右上角也需要显示」——与看板右上角的
 * `2026/11/05 星期四 · 数据加载时间 HH:mm:ss` 同一块；本页没有轮询/快照，所以取
 * 「明细请求结束的那一刻」，由 `useDashboardHeaderChrome` 格式化（与看板同一套日期/时间函数）。
 */
const loadedAt = ref<string | null>(null)

const { loadedAtSource, dataLoadedDateParts, dataLoadedTimeLabel } = useDashboardHeaderChrome({
  apiMode: false,
  localLoadedAt: loadedAt,
})


async function loadDetail(): Promise<void> {
  const token = ++requestToken
  loading.value = true
  loadError.value = ''
  exportHint.value = ''
  rows.value = []
  try {
    if (!moCode.value) throw new Error('缺少工单号，请从「在制工单查询看板」的工单WIP数字进入')
    const routeId = await resolveHmiWorkOrderWipDetailRouteId(boardFilters.value)
    if (!routeId) throw new Error('未找到当前看板路由，请回到看板重新选择筛选条件后再打开本页')
    const detail = await fetchHmiWorkOrderWipDetail(routeId, moCode.value)
    if (token !== requestToken) return
    rows.value = detail.rows ?? []
  } catch (error) {
    if (token !== requestToken) return
    loadError.value = error instanceof Error ? error.message : '工单WIP明细加载失败，请稍后重试'
  } finally {
    if (token === requestToken) {
      loading.value = false
      loadedAt.value = new Date().toISOString()
    }
  }
}

onMounted(loadDetail)

// 同一个页面内换工单（前进/后退、或手改 URL）时重新取数。
watch(
  () => `${moCode.value}::${JSON.stringify(boardFilters.value)}`,
  () => {
    if (route.name === 'work-order-wip-detail') void loadDetail()
  },
)

async function handleExport(): Promise<void> {
  if (exporting.value || rows.value.length === 0) return
  exporting.value = true
  exportHint.value = ''
  try {
    const result = await exportWorkOrderWipDetail(rows.value, { moCode: moCode.value })
    exportHint.value = `已导出 ${result.rowCount} 条：${result.fileName}`
  } catch (error) {
    exportHint.value = `导出失败：${error instanceof Error ? error.message : '请稍后重试'}`
  } finally {
    exporting.value = false
  }
}

</script>

<template>
  <div class="wip-detail-page dashboard-bg" data-ui-version="industrial-v2" aria-label="工单WIP明细">
    <!--
      新窗口打开的页面，看完直接关标签页 —— 顶栏不放「返回」；
      右上角与看板一致显示「日期 星期 · 数据加载时间」，时间取本次明细请求结束的时刻。
    -->
    <TechHeader height="88px" side-width="320px" right-width="340px" :tech-title="pageTitle" reference-contract>
      <template #right>
        <!--
          2026-11-05 用户：「蓝色按钮不只是退出全屏的，需要和其他看板页面一样鼠标悬浮展示按钮组，
          除了筛选按钮不需要」——所以直接复用看板顶栏那套悬浮工具栏（退出登录 / 全屏 / 返回看板入口 /
          用户信息），只把「筛选」关掉：明细页没有目录看板的筛选弹窗。
        -->
        <DashboardHeaderChrome
          :date-parts="dataLoadedDateParts"
          :time-label="dataLoadedTimeLabel"
          :loaded-at="loadedAtSource"
          show-toolbar
          hide-filter-action
        />
      </template>
    </TechHeader>

    <section class="wip-detail-panel">
      <header class="wip-detail-panel-head">
        <!-- 标题在顶栏已经有了，这里只放工单号/产线与条数，避免同一个标题在一屏里出现两遍。 -->
        <span v-if="subtitle" class="wip-detail-panel-subtitle">{{ subtitle }}</span>
        <span v-if="!loading && !loadError" class="wip-detail-panel-count">共 {{ rows.length }} 条</span>
        <!-- 用户要求：导出放在表格右上角（紧贴表头这一行，右对齐）。 -->
        <div class="wip-detail-panel-actions">
          <span v-if="exportHint" class="wip-detail-panel-hint" aria-live="polite">{{ exportHint }}</span>
          <button
            type="button"
            class="wip-detail-action is-primary"
            :disabled="exporting || loading || rows.length === 0 || Boolean(loadError)"
            :title="rows.length === 0 ? '没有可导出的明细' : `导出当前 ${rows.length} 条明细`"
            @click="handleExport"
          >{{ exporting ? '导出中…' : '导出 Excel' }}</button>
        </div>
      </header>

      <div class="wip-detail-panel-body" data-detail-row-snap="managed">
        <p v-if="loading" class="wip-detail-status">正在加载工单WIP明细…</p>
        <p v-else-if="loadError" class="wip-detail-status is-error">
          {{ loadError }}
          <button type="button" class="wip-detail-retry" @click="loadDetail">重试</button>
        </p>
        <p v-else-if="rows.length === 0" class="wip-detail-status">该工单暂无在制明细</p>
        <table v-else class="wip-detail-table">
          <colgroup>
            <col v-for="column in WORK_ORDER_WIP_DETAIL_COLUMNS" :key="column.key" />
          </colgroup>
          <thead>
            <tr>
              <th v-for="column in WORK_ORDER_WIP_DETAIL_COLUMNS" :key="column.key">{{ column.header }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, index) in rows" :key="`${row.rcard}-${row.opcode}-${index}`">
              <td v-for="column in WORK_ORDER_WIP_DETAIL_COLUMNS" :key="column.key">
                {{ workOrderWipDetailCellValue(row, column.key) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<style scoped>
.wip-detail-page {
  /*
   * 2026-11-05 用户要求「工单wip明细页面也要更改背景」，与组装在制工单看板保持一致
   * （两者都参考「生产工序WIP看板」）：
   *   · 底图钉在页面根元素上——industrial-v2 主题用 `background` 简写把 `.dashboard-bg` 的
   *     `url('/dashboard-bg.png')` 换成了纯渐变，`!important` 才能盖回主题；
   *   · 面板填充改为透明，让底图从表面透上来；
   *   · 表头带、面板头、偶数行斑马纹保持原样，可读性不变。
   */
  --wip-detail-surface: transparent;
  --wip-detail-accent: #08e5f3;
  --wip-detail-header: #cc787a;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: #f7f7fa;
  background: #010913 url('/dashboard-bg.png') center / cover no-repeat !important;
}

.wip-detail-action {
  min-width: 132px;
  height: 44px;
  padding: 0 18px;
  border: 1px solid rgba(8, 229, 243, 0.55);
  border-radius: 4px;
  color: var(--wip-detail-accent);
  background: rgba(8, 229, 243, 0.08);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}

.wip-detail-action:hover:not(:disabled) {
  color: #0a1628;
  background: var(--wip-detail-accent);
}

.wip-detail-action:disabled {
  border-color: rgba(173, 181, 195, 0.3);
  color: rgba(207, 233, 245, 0.45);
  background: rgba(173, 181, 195, 0.08);
  cursor: not-allowed;
}

.wip-detail-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  margin: 12px 16px 16px;
  overflow: hidden;
  border: 1px solid rgba(8, 229, 243, 0.35);
  border-radius: 6px;
  background: var(--wip-detail-surface);
}

.wip-detail-panel-head {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 16px;
  padding: 14px 20px;
  border-bottom: 1px solid rgba(8, 229, 243, 0.3);
  background: rgba(8, 229, 243, 0.08);
}

.wip-detail-panel-subtitle {
  min-width: 0;
  overflow: hidden;
  color: #cfe9f5;
  font-size: 24px;
  font-weight: 700;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.wip-detail-panel-count {
  color: #9fb6c9;
  font-size: 20px;
}

.wip-detail-panel-actions {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-left: auto;
}

.wip-detail-panel-hint {
  color: #7ef5ff;
  font-size: 18px;
}

.wip-detail-panel-body {
  flex: 1;
  min-height: 0;
  padding: 0 16px 8px;
  overflow: auto;
}

.wip-detail-status {
  margin: 0;
  padding: 48px 0;
  color: #cfe9f5;
  font-size: 24px;
  text-align: center;
}

.wip-detail-status.is-error {
  color: #ff9b9b;
}

.wip-detail-retry {
  margin-left: 12px;
  padding: 4px 14px;
  border: 1px solid rgba(255, 155, 155, 0.6);
  border-radius: 4px;
  color: #ff9b9b;
  background: none;
  font-size: 20px;
  cursor: pointer;
}

/*
 * 2026-11-05 用户要求「工单WIP明细表格字号适当加大」：26px → 正文 32px（与看板右侧明细表
 * 正文同号）、表头 30px。8 列仍能在一屏内排开，不需要横向滚动。
 */
.wip-detail-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 32px;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
}

.wip-detail-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 12px 10px;
  font-size: 30px;
  border: 1px solid rgba(173, 181, 195, 0.35);
  color: #fff;
  background: var(--wip-detail-header);
  font-weight: 700;
  white-space: nowrap;
}

.wip-detail-table td {
  padding: 10px;
  font-size: inherit;
  border: 1px solid rgba(173, 181, 195, 0.25);
  text-align: center;
  white-space: nowrap;
}

.wip-detail-table tbody tr:nth-child(even) {
  background: rgba(255, 255, 255, 0.03);
}

/*
 * 工业主题的全局表格规则会把表头压回 11px、行高压回 30px（见全局 `table th/td` 覆盖）；
 * 明细页独立使用大屏字号，和看板明细表一致。
 */
.wip-detail-page .wip-detail-table th {
  height: auto;
  font-size: 30px;
  line-height: 1.25;
}
.wip-detail-page .wip-detail-table td {
  height: auto;
  font-size: 32px;
  line-height: 1.25;
}
</style>
