<script setup lang="ts">
import { useId } from 'vue'
import UserAccountDialog from '@/components/common/UserAccountDialog.vue'
import DashboardTable from '@/components/dashboard/DashboardTable.vue'
import type { WorkOrderWipOperation, WorkOrderWipReport } from '@/api/kbn02WorkOrderWipPopups'
import type { useWorkOrderWipPopups } from '@/composables/useWorkOrderWipPopups'

defineProps<{ popups: ReturnType<typeof useWorkOrderWipPopups> }>()
const titleId = useId()
const operationColumns = [
  { key: 'moCode', label: '工单代码' },
  { key: 'opcode', label: '工序代码' },
  { key: 'opDescription', label: '工序描述' },
  { key: 'wipQty', label: 'WIP' },
  { key: 'passQty', label: '过站数' },
]
const reportColumns = [
  { key: 'moCode', label: '工单代码' },
  { key: 'rcard', label: '序列号' },
  { key: 'opcode', label: '工序代码' },
  { key: 'status', label: '状态' },
  { key: 'sscode', label: '产线' },
  { key: 'resCode', label: '资源' },
  { key: 'testTime', label: '测试时间' },
]
</script>

<template>
  <UserAccountDialog
    v-if="popups.operations.value"
    title="工单WIP"
    layout="data-table"
    :title-id="`${titleId}-operations`"
    @close="popups.close"
  >
    <DashboardTable
      class="work-order-wip-table work-order-wip-table--operations"
      data-detail-row-snap="managed"
      tabindex="0"
      :columns="operationColumns"
      :rows="popups.operations.value.rows"
      :caption="`${popups.operations.value.context.moCode} 工序WIP`"
      :state="popups.operations.value.loading ? 'loading' : popups.operations.value.error ? 'error' : 'ready'"
      :state-message="popups.operations.value.error"
      empty-label="该工单暂无工序WIP数据"
    >
      <template #cell-wipQty="{ row, value }">
        <button type="button" :disabled="!String(row.opcode ?? '').trim()" :aria-label="`查看 ${row.opcode} 工单详情`" @click="popups.openReports(row as WorkOrderWipOperation)">
          {{ value }}
        </button>
      </template>
    </DashboardTable>
    <template #footer>
      <footer class="work-order-wip-footer">
        <button v-if="popups.operations.value.error" type="button" @click="popups.openOperations(popups.operations.value.context.moCode)">重试</button>
        <span>共 {{ popups.operations.value.rows.length }} 条</span>
      </footer>
    </template>
  </UserAccountDialog>

  <UserAccountDialog
    v-if="popups.reports.value"
    title="工单详情"
    layout="data-table"
    :title-id="`${titleId}-reports`"
    @close="popups.closeReports"
  >
    <DashboardTable
      class="work-order-wip-table work-order-wip-table--reports"
      data-detail-row-snap="managed"
      tabindex="0"
      :columns="reportColumns"
      :rows="popups.reports.value.rows"
      :caption="`${popups.reports.value.context.moCode} ${popups.reports.value.operation.opcode} 工单详情`"
      :state="popups.reports.value.loading ? 'loading' : popups.reports.value.error ? 'error' : 'ready'"
      :state-message="popups.reports.value.error"
      empty-label="该工序暂无工单详情"
    >
      <template #cell-moCode="{ row, value }">
        <button type="button" :aria-label="`返回 ${value} 工单WIP`" @click="popups.reopenOperations(row as WorkOrderWipReport)">
          {{ value }}
        </button>
      </template>
    </DashboardTable>
    <template #footer>
      <footer class="work-order-wip-footer">
        <button type="button" @click="popups.closeReports">返回工单WIP</button>
        <span>共 {{ popups.reports.value.rows.length }} 条</span>
      </footer>
    </template>
  </UserAccountDialog>
</template>

<style scoped>
.work-order-wip-table {
  flex: 1 1 0%;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  scroll-snap-type: none;
  overscroll-behavior: contain;
}

.work-order-wip-table :deep(.dashboard-table) {
  width: 100%;
  table-layout: fixed;
}

.work-order-wip-table :deep(th),
.work-order-wip-table :deep(td) {
  height: auto !important;
  padding: 10px 12px !important;
  white-space: normal !important;
  overflow-wrap: break-word;
  word-break: break-all;
  text-overflow: clip;
  overflow: visible;
}

.work-order-wip-table :deep(th) {
  position: sticky;
  top: 0;
  z-index: 2;
  background: #172b43 !important;
}

.work-order-wip-table :deep(button) {
  max-width: 100%;
  font: inherit;
  white-space: normal;
  overflow-wrap: break-word;
  word-break: break-all;
}

.work-order-wip-table--operations :deep(th:nth-child(1)) { width: 30%; }
.work-order-wip-table--operations :deep(th:nth-child(2)) { width: 18%; }
.work-order-wip-table--operations :deep(th:nth-child(3)) { width: 32%; }
.work-order-wip-table--operations :deep(th:nth-child(4)),
.work-order-wip-table--operations :deep(th:nth-child(5)) { width: 10%; }
.work-order-wip-table--reports :deep(th:nth-child(1)) { width: 20%; }
.work-order-wip-table--reports :deep(th:nth-child(2)) { width: 24%; }
.work-order-wip-table--reports :deep(th:nth-child(3)) { width: 12%; }
.work-order-wip-table--reports :deep(th:nth-child(4)) { width: 8%; }
.work-order-wip-table--reports :deep(th:nth-child(5)) { width: 8%; }
.work-order-wip-table--reports :deep(th:nth-child(6)) { width: 10%; }
.work-order-wip-table--reports :deep(th:nth-child(7)) { width: 18%; }

.work-order-wip-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 52px;
  min-height: 52px;
  padding: 10px 22px;
  border-top: 1px solid #283344;
}
</style>
