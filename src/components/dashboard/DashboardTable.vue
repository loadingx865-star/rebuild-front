<script setup lang="ts">
import type { DashboardContentState } from './DashboardSection.vue'

export interface DashboardTableColumn {
  key: string
  label: string
  align?: 'left' | 'center' | 'right'
}

const props = withDefaults(
  defineProps<{
    columns: DashboardTableColumn[]
    rows: Array<Record<string, unknown>>
    compact?: boolean
    caption?: string
    state?: DashboardContentState
    skeletonRows?: number
    loadingLabel?: string
    emptyLabel?: string
    errorLabel?: string
    stateMessage?: string
    rowKey?: string
  }>(),
  {
    compact: false,
    caption: '数据表格',
    state: 'ready',
    skeletonRows: 4,
    loadingLabel: '正在加载表格',
    emptyLabel: '当前筛选条件暂无数据',
    errorLabel: '表格加载失败',
    stateMessage: '',
    rowKey: '',
  },
)

const effectiveState = () => (props.state === 'ready' && props.rows.length === 0 ? 'empty' : props.state)
const stateLabel = () => {
  const state = effectiveState()
  if (state === 'loading') return props.loadingLabel
  if (state === 'error') return props.errorLabel
  return props.emptyLabel
}
const stateMessage = () => {
  const state = effectiveState()
  if (props.stateMessage) return props.stateMessage
  if (state === 'loading') return '正在获取最新列表数据'
  if (state === 'error') return '请稍后重试或联系系统管理员'
  return '调整筛选条件后重试'
}
const rowIdentifier = (row: Record<string, unknown>, index: number) =>
  String((props.rowKey && row[props.rowKey]) ?? row.id ?? row.code ?? index)
</script>

<template>
  <div
    class="dashboard-table-wrap"
    :class="{ [`is-${effectiveState()}`]: effectiveState() !== 'ready' }"
    :aria-busy="effectiveState() === 'loading'"
  >
    <table
      class="dashboard-table"
      :class="{ compact }"
      :aria-label="caption"
      :aria-busy="effectiveState() === 'loading'"
    >
      <caption class="dashboard-sr-only">
        {{
          caption
        }}
      </caption>
      <thead>
        <tr>
          <th v-for="column in columns" :key="column.key" scope="col" :style="{ textAlign: column.align || 'center' }">
            {{ column.label }}
          </th>
        </tr>
      </thead>
      <tbody>
        <template v-if="effectiveState() === 'loading'">
          <tr v-for="index in Math.max(1, skeletonRows)" :key="`skeleton-${index}`" aria-hidden="true">
            <td v-for="column in columns" :key="column.key">
              <span class="dashboard-skeleton dashboard-skeleton--table" />
            </td>
          </tr>
        </template>
        <tr v-else-if="effectiveState() !== 'ready'">
          <td :colspan="Math.max(1, columns.length)">
            <div
              class="dashboard-state"
              :class="`is-${effectiveState()}`"
              :role="effectiveState() === 'error' ? 'alert' : 'status'"
              :aria-live="effectiveState() === 'error' ? 'assertive' : 'polite'"
            >
              <strong class="dashboard-state__label">{{ stateLabel() }}</strong>
              <span class="dashboard-state__message">{{ stateMessage() }}</span>
            </div>
          </td>
        </tr>
        <tr v-for="(row, index) in rows" v-else :key="rowIdentifier(row, index)">
          <td v-for="column in columns" :key="column.key" :style="{ textAlign: column.align || 'center' }">
            <slot :name="`cell-${column.key}`" :row="row" :value="row[column.key]" :index="index">
              {{ row[column.key] ?? '—' }}
            </slot>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.dashboard-table-wrap {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--ui-card-border, var(--border-color));
  border-radius: var(--radius-card, 8px);
  background: var(--ui-state-surface, transparent);
}

.dashboard-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  color: var(--text-primary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.dashboard-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 8px 10px;
  color: var(--text-secondary);
  background: color-mix(in srgb, var(--accent-blue) 12%, var(--tertiary-bg));
  border-bottom: 1px solid var(--ui-divider, color-mix(in srgb, var(--accent-cyan) 40%, transparent));
  font-weight: 700;
  font-size: 10px;
  letter-spacing: 0.035em;
  white-space: nowrap;
}

.dashboard-table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--ui-divider, color-mix(in srgb, var(--accent-blue) 16%, transparent));
  color: var(--text-primary);
  line-height: 1.35;
  white-space: nowrap;
}

.dashboard-table tbody tr:last-child td {
  border-bottom-color: transparent;
}

.dashboard-table tbody tr:hover td {
  background: color-mix(in srgb, var(--accent-cyan) 6%, transparent);
}

.dashboard-table.compact {
  font-size: 11px;
}

.dashboard-table.compact th,
.dashboard-table.compact td {
  padding: 5px 8px;
  font-size: 11px;
}

.dashboard-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.dashboard-skeleton--table {
  width: 80%;
  height: 12px;
}

/*
 * Chrome 70 适配（写法与 src/styles/dashboard-refresh.css 的焦点环一致）：
 * - `:where()` 需要 Chrome 88，且 lightningcss 只给 `:is()` 生成 `:-webkit-any()` 回退，
 *   对 `:where()` 不生成，故改用 `:is()`；
 * - 裸 `:focus-visible` 需要 Chrome 86，未知伪类会让**整条规则被丢弃**，故基准写作 `:focus`，
 *   再用 `:focus:not(:focus-visible)` 复位，使现代浏览器上鼠标点击不出现焦点环
 *   （等价于原来的 `:focus-visible`）。
 */
.dashboard-table-wrap :is(button, input, select, textarea, a):focus {
  outline: 2px solid var(--ui-focus-ring, var(--accent-cyan));
  outline-offset: 2px;
}

.dashboard-table-wrap :is(button, input, select, textarea, a):focus:not(:focus-visible) {
  outline: none;
}
</style>
