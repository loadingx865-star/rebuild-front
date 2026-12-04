<script setup lang="ts">
import type { EsdCellStatus } from '@/config/smtDataBase'

export type { EsdCellStatus } from '@/config/smtDataBase'

export interface EsdMatrixCell {
  station: string
  status: EsdCellStatus
  anomalyCount: number
}

export interface EsdMatrixData {
  machines: string[]
  rows: EsdMatrixCell[][]
}

defineProps<{
  data: EsdMatrixData
  title?: string
}>()
</script>

<template>
  <div class="esd-matrix">
    <div v-if="title" class="matrix-title">{{ title }}</div>
    <div class="matrix-scroll">
      <div
        class="matrix-grid"
        :style="{ gridTemplateColumns: `repeat(${data.machines.length}, minmax(72px, 1fr))` }"
      >
        <!-- 列头：机台 ID -->
        <div v-for="machine in data.machines" :key="machine" class="matrix-header-cell">
          {{ machine }}
        </div>
        <!-- 数据行 -->
        <template v-for="(row, rowIdx) in data.rows" :key="rowIdx">
          <div
            v-for="(cell, colIdx) in row"
            :key="`${rowIdx}-${colIdx}`"
            class="matrix-cell"
          >
            <span class="status-dot" :class="`status-${cell.status}`" />
            <span class="cell-station">{{ cell.station }}</span>
            <span class="cell-anomaly">异常次数: {{ cell.anomalyCount }}</span>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
@import '@/styles/tech-theme.css';

.esd-matrix {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.matrix-title {
  flex: 0 0 auto;
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  padding-bottom: 6px;
  margin-bottom: 6px;
  border-bottom: 1px solid var(--border-color);
}

.matrix-scroll {
  flex: 1 1 0;
  min-height: 0;
  overflow: auto;
}

.matrix-grid {
  display: grid;
  gap: 0;
  width: 100%;
}

.matrix-header-cell {
  padding: 5px 4px;
  text-align: center;
  font-size: 11px;
  font-weight: 700;
  color: #d7ecff;
  background: color-mix(in srgb, var(--accent-blue) 22%, var(--primary-bg));
  border-bottom: 1px solid color-mix(in srgb, var(--accent-cyan) 16%, transparent);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  position: sticky;
  top: 0;
  z-index: 1;
}

.matrix-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 5px 3px;
  background: var(--card-bg-solid);
  border: 1px solid color-mix(in srgb, var(--accent-cyan) 16%, transparent);
  border-top: none;
  border-left: none;
  min-height: 52px;
  overflow: hidden;
}

/* 首列左边框 */
.matrix-cell:nth-child(1) {
  border-left: 1px solid color-mix(in srgb, var(--accent-cyan) 16%, transparent);
}

/* 每行首个 cell 的左边框 */
.matrix-grid > .matrix-cell:first-child,
.matrix-grid > .matrix-cell:nth-child(n) {
  /* handled by JS dynamic column count; use border on all and remove via grid gap trick */
}

.status-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 2px;
  flex-shrink: 0;
}

.status-normal {
  background: rgb(4, 199, 43);
  box-shadow: 0 0 4px rgba(4, 199, 43, 0.5);
}

.status-alarm {
  background: rgb(234, 68, 49);
  box-shadow: 0 0 4px rgba(234, 68, 49, 0.5);
}

.status-warning {
  background: rgb(245, 201, 5);
  box-shadow: 0 0 4px rgba(245, 201, 5, 0.5);
}

.status-inactive {
  background: rgb(217, 217, 217);
}

.status-empty {
  /* 无数据按现场口径显示与 PointStatus=3 相同的灰色。 */
  background: rgb(217, 217, 217);
}

.cell-station {
  color: var(--text-primary);
  font-size: 10px;
  font-weight: 600;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
  line-height: 1.2;
}

.cell-anomaly {
  color: var(--text-secondary);
  font-size: 9px;
  text-align: center;
  white-space: nowrap;
  line-height: 1.1;
}
</style>
