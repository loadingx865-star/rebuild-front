<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import TimelyRateBoard, { type TimelyRateBoardMode } from '@/components/dashboard/TimelyRateBoard.vue'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { normalizeDashboardSnapshotQuery } from '@/api/dashboardSnapshotScope'
import { fetchHmiWorkOrderSnapshot } from '@/api/legacyDashboardSnapshots'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'

const props = defineProps<{ mode: TimelyRateBoardMode }>()
const route = useRoute()
const dashboardQuery = computed(() => buildDashboardQuery(route.query))
const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchHmiWorkOrderSnapshot(dashboardQuery.value, refreshOptions),
  {
    enabled: true,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
    scopeKey: () => JSON.stringify(normalizeDashboardSnapshotQuery(dashboardQuery.value)),
  },
)
</script>

<template>
  <TimelyRateBoard
    :mode="props.mode"
    :timely-rate="apiSnapshot.data.value?.timelyRate ?? null"
    :source-updated-at="apiSnapshot.data.value?.sourceUpdatedAt ?? null"
  />
</template>
