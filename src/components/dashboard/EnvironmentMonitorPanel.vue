<script setup lang="ts">
import { computed } from 'vue'
import BaseChart from '@/components/chart/BaseChart.vue'
import { createChartOption } from '@/chart/engine'
import { createGaugeTheme, dashboardTheme, type DashboardChartVisualPreset } from '@/chart/dashboardTheme'
import type { EChartsOptionType } from '@/plugins/echarts'
import type { A10Variant } from '@/config/smtLayoutProfiles'
import EsdMatrixChart from './EsdMatrixChart.vue'
import type { EsdMatrixData, EsdMatrixCell } from './EsdMatrixChart.vue'

interface EsdRow {
  zone: string
  status: string
  resistance: string
  standard: string
}

const props = withDefaults(
  defineProps<{
    variant: A10Variant
    esdData?: EsdRow[]
    esdMatrixData?: EsdMatrixData
    tempHumidData: {
      temp: number
      hum: number
      tempRange: string
      humRange: string
      status: string
    }
    visualPreset?: DashboardChartVisualPreset
  }>(),
  {
    esdData: () => [],
    esdMatrixData: undefined,
    visualPreset: 'default',
  },
)

const matrixData = computed<EsdMatrixData>(() => {
  if (props.esdMatrixData) return props.esdMatrixData
  // Fallback: convert legacy EsdRow[] to a single-row matrix
  if (props.esdData.length === 0) {
    return { machines: [], rows: [] }
  }
  const machines = props.esdData.map((row) => row.zone)
  const row: EsdMatrixCell[] = props.esdData.map((row) => ({
    station: row.zone,
    status: row.status === '正常' ? 'normal' : 'warning',
    anomalyCount: 0,
  }))
  return { machines, rows: [row] }
})

const tempGaugeOption = computed<EChartsOptionType>(() =>
  buildGaugeOption(props.tempHumidData.temp, 18, 28, '\u6e29\u5ea6', '#16e0ff', '\u00b0C'),
)
const humidGaugeOption = computed<EChartsOptionType>(() =>
  buildGaugeOption(props.tempHumidData.hum, 30, 70, '\u6e7f\u5ea6', '#22c55e', '%RH'),
)
function buildGaugeOption(
  value: number,
  min: number,
  max: number,
  name: string,
  color: string,
  unit: string,
): EChartsOptionType {
  const gaugeTheme = createGaugeTheme(dashboardTheme, color)
  return createChartOption({
    type: 'gauge',
    data: { value, name },
    config: {
      series: [
        {
          min,
          max,
          ...gaugeTheme,
          detail: {
            ...(gaugeTheme.detail as Record<string, unknown>),
            formatter: `{value}${unit}`,
          },
        },
      ],
    },
  })
}
</script>

<template>
  <div v-if="variant === 'FULL'" class="region-panel tech-card env-panel env-combo">
    <div class="esd-section">
      <EsdMatrixChart :data="matrixData" />
    </div>
    <div class="gauge-section">
      <div class="gauge-card">
        <BaseChart :option="tempGaugeOption" :visual-preset="visualPreset" :style="{ width: '100%', height: '100%' }" />
      </div>
      <div class="gauge-card">
        <BaseChart
          :option="humidGaugeOption"
          :visual-preset="visualPreset"
          :style="{ width: '100%', height: '100%' }"
        />
      </div>
    </div>
  </div>

  <div v-else-if="variant === 'TEMP_HUMID'" class="region-panel tech-card env-panel temp-panel">
    <div class="gauge-card">
      <BaseChart :option="tempGaugeOption" :visual-preset="visualPreset" :style="{ width: '100%', height: '100%' }" />
    </div>
    <div class="gauge-card">
      <BaseChart :option="humidGaugeOption" :visual-preset="visualPreset" :style="{ width: '100%', height: '100%' }" />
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
  padding: 6px;
  display: flex;
  flex-direction: column;
  background: var(--card-bg-solid) !important;
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-card);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.env-combo {
  display: grid;
  grid-template-columns: minmax(0, 54%) minmax(0, 46%);
  gap: 6px;
}
.esd-section {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.gauge-section {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 1px 0;
  box-sizing: border-box;
  overflow: hidden;
  contain: layout paint;
}
.temp-panel {
  gap: 2px;
}
.gauge-card {
  flex: 1 1 calc((100% - 4px) / 2);
  height: calc((100% - 4px) / 2);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  contain: layout paint;
}
.section-title {
  flex: 0 0 auto;
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  padding-bottom: 6px;
  margin-bottom: 8px;
  border-bottom: 1px solid var(--border-color);
}
.text-warning {
  color: var(--accent-orange);
  font-weight: 700;
}
.text-success {
  color: var(--accent-green);
  font-weight: 700;
}
.top3-stack {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 10px;
  overflow: hidden;
}
.top3-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.top3-title {
  color: var(--text-primary);
  font-size: 11px;
  font-weight: 700;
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

.gauge-card {
  border-radius: 8px;
  background: radial-gradient(circle at 50% 20%, rgba(4, 196, 231, 0.09), rgba(10, 22, 40, 0.1) 58%);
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
