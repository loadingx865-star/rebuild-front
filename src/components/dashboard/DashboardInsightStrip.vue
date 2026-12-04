<script lang="ts">
export type DashboardInsightStatus = 'neutral' | 'normal' | 'warning' | 'abnormal'
export type DashboardInsightState = 'ready' | 'loading' | 'empty' | 'error'

export interface DashboardInsightItem {
  key?: string
  label: string
  value: string | number
  unit?: string
  detail?: string
  status?: DashboardInsightStatus
}
</script>

<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    items: DashboardInsightItem[]
    state?: DashboardInsightState
    ariaLabel?: string
    loadingLabel?: string
    emptyLabel?: string
    errorLabel?: string
    stateMessage?: string
    skeletonCount?: number
  }>(),
  {
    state: 'ready',
    ariaLabel: '关键洞察',
    loadingLabel: '洞察数据加载中',
    emptyLabel: '暂无关键洞察',
    errorLabel: '洞察数据加载失败',
    stateMessage: '',
    skeletonCount: 3,
  },
)

const statusLabels: Record<DashboardInsightStatus, string> = {
  neutral: '信息',
  normal: '正常',
  warning: '预警',
  abnormal: '异常',
}

const resolvedState = computed<DashboardInsightState>(() =>
  props.state === 'ready' && props.items.length === 0 ? 'empty' : props.state,
)

const stateCopy = computed(() => {
  if (resolvedState.value === 'loading') {
    return {
      label: props.loadingLabel,
      message: props.stateMessage || '正在汇总最新指标',
    }
  }

  if (resolvedState.value === 'error') {
    return {
      label: props.errorLabel,
      message: props.stateMessage || '请稍后重试或联系系统管理员',
    }
  }

  return {
    label: props.emptyLabel,
    message: props.stateMessage || '当前筛选条件下没有需要关注的指标',
  }
})

const getItemAriaLabel = (item: DashboardInsightItem) => {
  const status = statusLabels[item.status ?? 'neutral']
  const unit = item.unit ? ` ${item.unit}` : ''
  const detail = item.detail ? `，${item.detail}` : ''
  return `${item.label}：${item.value}${unit}，状态：${status}${detail}`
}
</script>

<template>
  <section
    class="dashboard-insight-strip"
    :class="`is-${resolvedState}`"
    :aria-label="ariaLabel"
    :aria-busy="resolvedState === 'loading'"
  >
    <ul v-if="resolvedState === 'ready'" class="dashboard-insight-strip__list">
      <li
        v-for="(item, index) in items"
        :key="item.key ?? `${item.label}-${index}`"
        class="dashboard-insight"
        :class="`is-${item.status ?? 'neutral'}`"
        :aria-label="getItemAriaLabel(item)"
      >
        <span v-if="$slots.icon" class="dashboard-insight__icon" aria-hidden="true">
          <slot name="icon" :item="item" :index="index" />
        </span>
        <span class="dashboard-insight__copy">
          <span class="dashboard-insight__label">
            <span class="dashboard-insight__status" aria-hidden="true" />
            {{ item.label }}
          </span>
          <span class="dashboard-insight__metric">
            <strong>{{ item.value }}</strong>
            <span v-if="item.unit">{{ item.unit }}</span>
          </span>
          <span v-if="item.detail" class="dashboard-insight__detail">{{ item.detail }}</span>
        </span>
      </li>
    </ul>

    <template v-else-if="resolvedState === 'loading'">
      <span class="dashboard-sr-only" role="status" aria-live="polite">{{ stateCopy.label }}</span>
      <div class="dashboard-insight-strip__skeletons" aria-hidden="true">
        <span v-for="index in Math.max(1, skeletonCount)" :key="index" class="dashboard-insight__skeleton">
          <i />
          <i />
        </span>
      </div>
    </template>

    <slot v-else :name="resolvedState" :label="stateCopy.label" :message="stateCopy.message">
      <div
        class="dashboard-insight-strip__state"
        :role="resolvedState === 'error' ? 'alert' : 'status'"
        :aria-live="resolvedState === 'error' ? 'assertive' : 'polite'"
      >
        <strong>{{ stateCopy.label }}</strong>
        <span>{{ stateCopy.message }}</span>
      </div>
    </slot>
  </section>
</template>

<style scoped>
.dashboard-insight-strip {
  width: 100%;
  min-width: 0;
  min-height: 0;
  color: var(--text-primary);
}

.dashboard-insight-strip__list {
  display: flex;
  min-width: 0;
  min-height: 58px;
  margin: 0;
  padding: 0;
  list-style: none;
  border-block: 1px solid var(--border-color);
}

.dashboard-insight {
  --dashboard-insight-color: var(--accent-blue);
  display: flex;
  flex: 1 1 0;
  align-items: center;
  gap: var(--space-md);
  min-width: 0;
  padding: var(--space-md) var(--space-xl);
}

.dashboard-insight + .dashboard-insight {
  border-inline-start: 1px solid var(--border-color);
}

.dashboard-insight.is-normal {
  --dashboard-insight-color: var(--accent-green);
}

.dashboard-insight.is-warning {
  --dashboard-insight-color: var(--accent-orange);
}

.dashboard-insight.is-abnormal {
  --dashboard-insight-color: var(--accent-red);
}

.dashboard-insight__icon {
  display: inline-grid;
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  place-items: center;
  color: var(--dashboard-insight-color);
}

.dashboard-insight__icon :deep(svg) {
  width: 20px;
  height: 20px;
  stroke-width: 1.8;
}

.dashboard-insight__copy {
  display: grid;
  grid-template-columns: minmax(0, auto) minmax(0, 1fr);
  align-items: baseline;
  gap: 2px var(--space-md);
  min-width: 0;
}

.dashboard-insight__label {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  min-width: 0;
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dashboard-insight__status {
  flex: 0 0 6px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dashboard-insight-color);
}

.dashboard-insight__metric {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-xs);
  min-width: 0;
  color: var(--dashboard-insight-color);
  font-variant-numeric: tabular-nums;
}

.dashboard-insight__metric strong {
  overflow: hidden;
  font-size: 18px;
  line-height: 1.1;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dashboard-insight__metric span {
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.35;
  white-space: nowrap;
}

.dashboard-insight__detail {
  grid-column: 1 / -1;
  min-width: 0;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dashboard-insight-strip__skeletons {
  display: flex;
  min-width: 0;
  min-height: 58px;
  border-block: 1px solid var(--border-color);
}

.dashboard-insight__skeleton {
  display: grid;
  flex: 1 1 0;
  align-content: center;
  gap: var(--space-sm);
  min-width: 0;
  padding: var(--space-md) var(--space-xl);
}

.dashboard-insight__skeleton + .dashboard-insight__skeleton {
  border-inline-start: 1px solid var(--border-color);
}

.dashboard-insight__skeleton i {
  display: block;
  height: 10px;
  border-radius: var(--radius-control);
  background: var(--ui-skeleton-base);
  animation: dashboard-insight-pulse 1.4s ease-in-out infinite;
}

.dashboard-insight__skeleton i:first-child {
  width: 48%;
}

.dashboard-insight__skeleton i:last-child {
  width: 72%;
  background: var(--ui-skeleton-highlight);
  animation-delay: 160ms;
}

.dashboard-insight-strip__state {
  display: flex;
  min-width: 0;
  min-height: 58px;
  align-items: center;
  justify-content: center;
  gap: var(--space-md);
  padding: var(--space-md) var(--space-xl);
  border-block: 1px solid var(--border-color);
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.4;
}

.dashboard-insight-strip__state strong {
  color: var(--text-primary);
  font-size: 14px;
}

.dashboard-insight-strip.is-error .dashboard-insight-strip__state strong {
  color: var(--accent-red);
}

@keyframes dashboard-insight-pulse {
  50% {
    opacity: 0.38;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dashboard-insight__skeleton i {
    animation: none;
  }
}
</style>
