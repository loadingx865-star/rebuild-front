<script setup lang="ts">
import { computed } from 'vue'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import {
  formatDashboardLoadDate,
  formatDashboardLoadTime,
  splitDashboardLoadDateLabel,
} from '@/utils/formatDashboardLoadTime'

const props = withDefaults(
  defineProps<{
    title: string
    presentationVariant?: 'default' | 'demo-hmi'
    loadedAt?: string | null
    stale?: boolean
    staleMinutes?: number
    showExitFullscreen?: boolean
    showCustomerMark?: boolean
  }>(),
  {
    presentationVariant: 'default',
    loadedAt: null,
    stale: false,
    staleMinutes: 5,
    showExitFullscreen: false,
    showCustomerMark: false,
  },
)

const emit = defineEmits<{ exitFullscreen: [] }>()

const dateParts = computed(() => splitDashboardLoadDateLabel(formatDashboardLoadDate(props.loadedAt)))
const timeLabel = computed(() => formatDashboardLoadTime(props.loadedAt))
</script>

<template>
  <TechHeader
    class="smt-production-header"
    :height="presentationVariant === 'demo-hmi' ? '100px' : '104px'"
    :side-width="presentationVariant === 'demo-hmi' ? '470px' : '420px'"
    :right-width="presentationVariant === 'demo-hmi' ? '430px' : '860px'"
    :tech-title="title"
    reference-contract
  >
    <template #right>
      <DashboardHeaderChrome
        :date-parts="dateParts"
        :time-label="timeLabel"
        :loaded-at="loadedAt"
        :stale="stale"
        :stale-minutes="staleMinutes"
        :show-exit-fullscreen="showExitFullscreen"
        @exit-fullscreen="emit('exitFullscreen')"
      >
        <template #trailing>
          <img v-if="showCustomerMark" class="smt-production-header__customer" src="/customer-mark.svg" alt="示例客户" />
        </template>
      </DashboardHeaderChrome>
    </template>
  </TechHeader>
</template>

<style scoped>
.smt-production-header {
  box-sizing: border-box;
}
.smt-production-header__customer {
  flex: 0 0 auto;
  width: 58px;
  height: 58px;
  object-fit: contain;
}
</style>
