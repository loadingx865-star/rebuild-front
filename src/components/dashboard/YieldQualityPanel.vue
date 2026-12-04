<script setup lang="ts">
import BaseChart from '@/components/chart/BaseChart.vue'
import type { DashboardChartVisualPreset } from '@/chart/dashboardTheme'
import type { EChartsOptionType } from '@/plugins/echarts'
import type { A9Variant } from '@/config/smtLayoutProfiles'

interface TopRow {
  name: string
  value: string
  extra: string
}

const props = withDefaults(
  defineProps<{
    variant: A9Variant
    firstPassOption: EChartsOptionType
    finalYieldOption: EChartsOptionType
    yieldRateData: {
      firstPassYield: number
      firstPassYieldTarget: number
      finalYield: number
    }
    topRows: TopRow[]
    visualPreset?: DashboardChartVisualPreset
  }>(),
  {
    visualPreset: 'default',
  },
)

const finalTopRows = props.topRows.map((row, index) => {
  const count = Number(row.value) || 0
  const ratio = Number.parseFloat(row.extra) || 0
  return {
    name: row.name,
    value: String(Math.max(1, Math.round(count * (0.55 - index * 0.06)))),
    extra: `${Math.max(0.01, ratio * (0.55 - index * 0.06)).toFixed(2)}%`,
  }
})
</script>

<template>
  <div v-if="variant === 'DUAL_TOP3'" class="region-panel tech-card quality-panel quality-combo">
    <div class="quality-rings vertical-rings">
      <div class="ring-item compact-ring">
        <div class="ring-chart">
          <BaseChart
            :option="firstPassOption"
            :visual-preset="visualPreset"
            :style="{ width: '100%', height: '100%' }"
          />
        </div>
        <div class="ring-title">一次良率</div>
        <div class="ring-target">目标：{{ yieldRateData.firstPassYieldTarget }}%</div>
      </div>
      <div class="ring-item compact-ring">
        <div class="ring-chart">
          <BaseChart
            :option="finalYieldOption"
            :visual-preset="visualPreset"
            :style="{ width: '100%', height: '100%' }"
          />
        </div>
        <div class="ring-title">最终良率</div>
        <div class="ring-target">目标：100%</div>
      </div>
    </div>
    <div class="top3-stack">
      <div class="top3-group">
        <div class="top3-title">一次良率TOP3</div>
        <div v-for="(row, index) in topRows" :key="`first-${row.name}`" class="top3-row">
          <span class="top3-name">{{ row.name }}</span>
          <span class="top3-count" :class="`rank-${index + 1}`">{{ row.value }}</span>
          <span class="top3-ratio">{{ row.extra }}</span>
        </div>
      </div>
      <div class="top3-group">
        <div class="top3-title">最终良率TOP3</div>
        <div v-for="(row, index) in finalTopRows" :key="`final-${row.name}`" class="top3-row">
          <span class="top3-name">{{ row.name }}</span>
          <span class="top3-count" :class="`rank-${index + 1}`">{{ row.value }}</span>
          <span class="top3-ratio">{{ row.extra }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
@import '@/styles/tech-theme.css';
.region-panel {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  max-height: 100%;
  padding: 8px;
  display: flex;
  flex-direction: column;
  background: var(--card-bg-solid) !important;
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-card);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.quality-combo {
  display: grid;
  grid-template-columns: 42% minmax(0, 1fr);
  gap: 8px;
}
.quality-rings {
  display: flex;
  gap: 6px;
  min-width: 0;
  min-height: 0;
}
.vertical-rings {
  width: auto;
  height: 100%;
  flex: none;
  flex-direction: column;
  overflow: hidden;
}
.ring-item {
  min-height: 0;
  flex: 1 1 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
.ring-chart {
  width: 100%;
  flex: 1 1 0;
  min-height: 0;
  overflow: hidden;
}
.compact-ring .ring-chart {
  min-height: 0;
}
.ring-title {
  color: var(--text-primary);
  font-size: 11px;
  font-weight: 700;
  line-height: 1.15;
}
.ring-target {
  color: var(--text-secondary);
  font-size: 9px;
  line-height: 1.15;
}
.top3-stack {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
  overflow: hidden;
}
.top3-group {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  overflow: hidden;
}
.top3-title {
  flex: 0 0 auto;
  color: var(--text-primary);
  font-size: 11px;
  font-weight: 700;
  line-height: 1.1;
}
.top3-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 28px 42px;
  align-items: center;
  gap: 5px;
  min-height: 0;
  height: 22px;
  color: var(--text-primary);
  font-size: 10px;
}
.top3-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.top3-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  color: #fff;
  font-weight: 700;
}
.rank-1 {
  background: #dc2626;
}
.rank-2 {
  background: #f59e0b;
}
.rank-3 {
  background: #facc15;
  color: #0a1628;
}
.top3-ratio {
  color: var(--text-primary);
  text-align: right;
  white-space: nowrap;
}
.region-panel {
  border-color: color-mix(in srgb, var(--border-color) 78%, var(--accent-cyan));
  box-shadow:
    inset 0 1px 0 rgba(176, 196, 216, 0.08),
    0 10px 26px rgba(0, 0, 0, 0.22);
}

.ring-item {
  border-radius: 8px;
  background: linear-gradient(180deg, rgba(24, 144, 255, 0.06), rgba(4, 196, 231, 0.02));
}

.ring-title {
  color: var(--text-primary);
  text-shadow: 0 0 10px color-mix(in srgb, var(--accent-cyan) 18%, transparent);
}

.top3-row {
  padding: 0 6px;
  border: 1px solid color-mix(in srgb, var(--border-color) 72%, transparent);
  border-radius: 6px;
  background: rgba(10, 22, 40, 0.28);
}

.top3-count {
  border-radius: 4px;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18);
}

.rank-1 {
  background: linear-gradient(180deg, #ef4444, #b91c1c);
}
.rank-2 {
  background: linear-gradient(180deg, #f59e0b, #d97706);
}
.rank-3 {
  background: linear-gradient(180deg, #40a9ff, #1890ff);
  color: #eaf4ff;
}
</style>
