<script setup lang="ts">
import type { DashboardContentState } from './DashboardSection.vue'

export interface DashboardKpiItem {
  label: string
  value: string | number | null | undefined
  unit?: string
  status?: 'normal' | 'success' | 'warning' | 'danger'
  hint?: string
}

const props = withDefaults(
  defineProps<{
    items: DashboardKpiItem[]
    state?: DashboardContentState
    skeletonCount?: number
    loadingLabel?: string
    emptyLabel?: string
    errorLabel?: string
    stateMessage?: string
  }>(),
  {
    state: 'ready',
    skeletonCount: 3,
    loadingLabel: '正在加载指标',
    emptyLabel: '暂无指标数据',
    errorLabel: '指标加载失败',
    stateMessage: '',
  },
)

const stateCopy = {
  loading: () => ({ label: props.loadingLabel, message: props.stateMessage || '正在获取最新统计结果' }),
  empty: () => ({ label: props.emptyLabel, message: props.stateMessage || '当前筛选条件暂无可展示指标' }),
  error: () => ({ label: props.errorLabel, message: props.stateMessage || '请稍后重试或联系系统管理员' }),
} as const

const getStateCopy = (state: DashboardContentState) =>
  state === 'ready' ? { label: '', message: '' } : stateCopy[state]()
</script>

<template>
  <div class="dashboard-kpi-strip" :class="{ [`is-${state}`]: state !== 'ready' }" :aria-busy="state === 'loading'">
    <template v-if="state === 'ready' && items.length > 0">
      <article v-for="(item, index) in items" :key="`${item.label}-${index}`" class="dashboard-kpi">
        <span class="dashboard-kpi__label">{{ item.label }}</span>
        <span
          class="dashboard-kpi__value"
          :class="item.status ? `is-${item.status}` : ''"
          :aria-label="`${item.label}: ${item.value ?? '暂无'}${item.unit ? ` ${item.unit}` : ''}`"
        >
          {{ item.value ?? '—' }}<small v-if="item.unit">{{ item.unit }}</small>
        </span>
        <span v-if="item.hint" class="dashboard-kpi__hint">{{ item.hint }}</span>
      </article>
    </template>
    <template v-else-if="state === 'loading'">
      <article
        v-for="index in Math.max(1, skeletonCount)"
        :key="`skeleton-${index}`"
        class="dashboard-kpi dashboard-kpi--skeleton"
        aria-hidden="true"
      >
        <span class="dashboard-skeleton dashboard-skeleton--label" />
        <span class="dashboard-skeleton dashboard-skeleton--value" />
      </article>
    </template>
    <div
      v-else
      class="dashboard-state dashboard-kpi-strip__state"
      :class="`is-${state === 'ready' ? 'empty' : state}`"
      :role="state === 'error' ? 'alert' : 'status'"
      :aria-live="state === 'error' ? 'assertive' : 'polite'"
    >
      <strong class="dashboard-state__label">{{ state === 'ready' ? emptyLabel : getStateCopy(state).label }}</strong>
      <span class="dashboard-state__message">{{
        state === 'ready' ? stateMessage || '当前筛选条件暂无可展示指标' : getStateCopy(state).message
      }}</span>
    </div>
  </div>
</template>

<style scoped>
.dashboard-kpi-strip {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 1px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--ui-card-border, var(--border-color));
  border-radius: var(--radius-card, 8px);
  background: var(--ui-divider, var(--border-color));
  box-shadow:
    inset 0 1px 0 rgba(135, 224, 255, 0.12),
    0 0 12px rgba(0, 151, 224, 0.08);
}

.dashboard-kpi {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 3px;
  min-width: 0;
  min-height: 68px;
  padding: 10px 14px;
  background: var(--ui-state-surface, var(--card-bg-solid, rgba(14, 30, 53, 0.92)));
  box-shadow: inset 0 1px 0 rgba(135, 224, 255, 0.05);
}

.dashboard-kpi:last-child {
  border-right: 0;
}

.dashboard-kpi__label,
.dashboard-kpi__hint {
  overflow: hidden;
  color: var(--ui-kpi-label, var(--text-secondary));
  font-size: 11px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dashboard-kpi__value {
  color: var(--ui-kpi-value, var(--text-primary));
  font-size: 26px;
  line-height: 1;
  font-weight: 700;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 0 12px rgba(48, 207, 255, 0.18);
}

.dashboard-kpi__value small {
  margin-left: 4px;
  color: var(--ui-kpi-unit, var(--text-muted));
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0;
}

.dashboard-kpi__value.is-success {
  color: #45e58a;
  text-shadow: 0 0 12px rgba(69, 229, 138, 0.18);
}
.dashboard-kpi__value.is-warning {
  color: #ffd166;
  text-shadow: 0 0 12px rgba(255, 209, 102, 0.16);
}
.dashboard-kpi__value.is-danger {
  color: #ff6b6b;
  text-shadow: 0 0 12px rgba(255, 107, 107, 0.16);
}

.dashboard-kpi--skeleton {
  gap: 8px;
}

.dashboard-skeleton {
  display: block;
  border-radius: 4px;
  background: linear-gradient(
    90deg,
    var(--ui-skeleton-base, rgba(176, 196, 216, 0.1)) 25%,
    var(--ui-skeleton-highlight, rgba(85, 197, 232, 0.22)) 50%,
    var(--ui-skeleton-base, rgba(176, 196, 216, 0.1)) 75%
  );
  background-size: 200% 100%;
  animation: dashboard-skeleton-shimmer 1.4s ease-in-out infinite;
}

.dashboard-skeleton--label {
  width: 45%;
  height: 10px;
}

.dashboard-skeleton--value {
  width: 72%;
  height: 24px;
}

.dashboard-kpi-strip__state {
  grid-column: 1 / -1;
  min-height: 68px;
  border: 0;
  border-radius: 0;
}

@keyframes dashboard-skeleton-shimmer {
  from {
    background-position: 100% 0;
  }
  to {
    background-position: -100% 0;
  }
}
</style>
