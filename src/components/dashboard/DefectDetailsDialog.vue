<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import UserAccountDialog from '@/components/common/UserAccountDialog.vue'
import DashboardTable, { type DashboardTableColumn } from '@/components/dashboard/DashboardTable.vue'
import type { DefectDetailRow, DefectRankingType } from '@/types/defectDetails'
import FeederDetailTablePagination from '@/components/dashboard/FeederDetailTablePagination.vue'
import { useDefectDetailsPagination } from '@/composables/useDefectDetailsPagination'

const props = defineProps<{
  open: boolean
  rankingType: DefectRankingType
  loading: boolean
  error: string
  rows: DefectDetailRow[]
}>()
const emit = defineEmits<{ close: []; retry: [] }>()
const titleId = useId()
const title = computed(() => props.rankingType === 'FIRST_PASS' ? '一次不良TOP3明细' : '最终不良TOP3明细')
const viewport = ref<HTMLElement | null>(null)
const pagination = useDefectDetailsPagination(() => props.rows, () => [props.open, props.rankingType], viewport)
const { page, currentPage, totalPages, pageInput } = pagination
const displayError = computed(() => props.error || pagination.error.value)
const state = computed(() => props.loading ? 'loading' : displayError.value ? 'error' : !pagination.ready.value ? 'loading' : 'ready')
function retry() {
  if (props.error) emit('retry')
  else void pagination.rebuild()
}
const columns: DashboardTableColumn[] = [
  { key: 'rankNo', label: 'TOP排名' },
  { key: 'sn', label: 'SN' },
  { key: 'moCode', label: 'MOCODE工单号' },
  { key: 'sscode', label: 'SSCODE线体' },
  { key: 'failureDescription', label: '不良原因', align: 'left' },
  { key: 'status', label: '状态' },
]
</script>

<template>
  <UserAccountDialog
    v-if="open"
    :title="title"
    :title-id="`${titleId}-defect-details`"
    layout="data-table"
    @close="emit('close')"
  >
    <div ref="viewport" class="defect-details-viewport">
      <DashboardTable
      class="defect-details-table"
      data-detail-row-snap="managed"
      tabindex="0"
      :columns="columns"
      :rows="page?.rows ?? []"
      :caption="title"
      :state="state"
      :state-message="displayError || '当前TOP3暂无不良明细'"
      :skeleton-rows="1"
      loading-label="正在加载不良明细"
      error-label="不良明细加载失败"
      empty-label="暂无不良明细"
      />
    </div>
    <template #footer>
      <footer class="defect-details-footer">
        <span role="status" aria-live="polite">
          <template v-if="state === 'loading'">正在加载全部明细</template>
          <template v-else-if="displayError">明细加载失败</template>
          <template v-else>
            共 {{ rows.length }} 条
            <span v-if="page"> · 第 {{ page.firstRecord }}–{{ page.lastRecord }} 条</span>
            <span v-if="page?.continuation" class="defect-details-continuation">
              同一记录第 {{ page.continuation.part }}/{{ page.continuation.total }} 部分 · 超长字段按顺序续显
            </span>
          </template>
        </span>
        <button v-if="displayError && !loading" type="button" @click="retry">重试</button>
        <FeederDetailTablePagination
          v-if="rows.length > 0"
          v-model:page-input="pageInput"
          :current-page="currentPage" :total-pages="totalPages"
          :disabled="state !== 'ready'"
          label="不良明细分页"
          @first="pagination.handleFirstPage" @previous="pagination.handlePreviousPage"
          @next="pagination.handleNextPage" @last="pagination.handleLastPage"
          @commit="pagination.commitPageInput"
        />
      </footer>
    </template>
  </UserAccountDialog>
</template>

<style scoped>
.defect-details-viewport {
  position: relative;
  flex: 1 1 0%;
  min-width: 0;
  min-height: 0;
}

.defect-details-table {
  flex: none;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow: visible;
}

.defect-details-table :deep(.dashboard-table) {
  width: 100%;
  table-layout: fixed;
}

.defect-details-table :deep(th),
.defect-details-table :deep(td) {
  height: auto !important;
  padding: 10px 12px !important;
  white-space: pre-wrap !important;
  overflow-wrap: break-word;
  word-break: break-all;
  text-overflow: clip;
  overflow: visible;
}

.defect-details-table :deep(th) {
  position: sticky;
  top: 0;
  z-index: 2;
  background: #172b43 !important;
}

.defect-details-table :deep(th:nth-child(1)) { width: 8%; }
.defect-details-table :deep(th:nth-child(2)) { width: 20%; }
.defect-details-table :deep(th:nth-child(3)) { width: 17%; }
.defect-details-table :deep(th:nth-child(4)) { width: 12%; }
.defect-details-table :deep(th:nth-child(5)) { width: 31%; }
.defect-details-table :deep(th:nth-child(6)) { width: 12%; }

.defect-details-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  min-height: 84px;
  padding: 10px 22px;
  border-top: 1px solid #283344;
}

.defect-details-footer button {
  font: inherit;
}

.defect-details-continuation { display: block; }
.defect-details-footer :deep(input) { width: 4em; font: inherit; }
.defect-details-footer :deep(button) { font: inherit; }
</style>
