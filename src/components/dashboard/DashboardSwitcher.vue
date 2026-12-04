<script setup lang="ts">
import { computed, inject } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  buildZeroDefectFamilySwitchQuery,
  mergeDashboardSwitchQuery,
  ZERO_DEFECT_FAMILY_SWITCH_KEY,
  type ZeroDefectFamilyRouteName,
  zeroDefectFamilyDashboardCode,
} from '@/utils/zeroDefectFamilySwitch'
import { ensureDashboardRouteCatalog } from '@/api/dashboardFilters'

const props = withDefaults(
  defineProps<{
    activeRouteName?: ZeroDefectFamilyRouteName
    previewQuery?: Record<string, string>
  }>(),
  {
    previewQuery: () => ({}),
  },
)

const route = useRoute()
const router = useRouter()
const switchInPortal = inject(ZERO_DEFECT_FAMILY_SWITCH_KEY, null)

const dashboardRoutes = [
  { name: 'zero-defect' as const, label: '零缺陷看板' },
  { name: 'personnel-qualification' as const, label: '人员资质看板' },
]

const resolvedRouteName = computed<ZeroDefectFamilyRouteName | null>(() => {
  if (props.activeRouteName) return props.activeRouteName
  if (route.name === 'zero-defect' || route.name === 'personnel-qualification') {
    return route.name
  }
  return null
})

const currentIndex = computed(() => {
  const name = resolvedRouteName.value
  if (!name) return -1
  return dashboardRoutes.findIndex((item) => item.name === name)
})

let navigationGeneration = 0

const navigateTo = async (index: number): Promise<void> => {
  const target = dashboardRoutes[index]
  if (!target || index === currentIndex.value) return

  if (switchInPortal) {
    await switchInPortal(target.name)
    return
  }

  const generation = ++navigationGeneration
  const sourceQuery = mergeDashboardSwitchQuery(route.query, props.previewQuery)
  try {
    // The family catalogs are loaded lazily. Resolve the target route before
    // building its query so a direct ZeroDefect -> KBN-07 switch never drops
    // the routeId merely because the target catalog has not been requested yet.
    await ensureDashboardRouteCatalog(zeroDefectFamilyDashboardCode(target.name))
  } catch (error) {
    console.warn('[KBN-06/KBN-07] 看板切换前路由目录加载失败，继续使用当前筛选上下文', error)
  }
  if (generation !== navigationGeneration) return

  const query = buildZeroDefectFamilySwitchQuery(target.name, sourceQuery)
  void router.push({ name: target.name, query })
}
</script>

<template>
  <div class="dashboard-switcher-zone">
    <nav class="dashboard-switcher" aria-label="看板切换">
      <button
        class="dashboard-switcher__button"
        type="button"
        :disabled="currentIndex === 0"
        :aria-pressed="currentIndex === 0"
        aria-label="切换到零缺陷看板"
        title="零缺陷看板"
        @click="navigateTo(0)"
      >
        <span aria-hidden="true">≪</span>
      </button>
      <button
        class="dashboard-switcher__button"
        type="button"
        :disabled="currentIndex === 1"
        :aria-pressed="currentIndex === 1"
        aria-label="切换到人员资质看板"
        title="人员资质看板"
        @click="navigateTo(1)"
      >
        <span aria-hidden="true">≫</span>
      </button>
    </nav>
  </div>
</template>

<style scoped>
.dashboard-switcher-zone {
  position: absolute;
  left: 0;
  bottom: 0;
  z-index: 40;
  width: 168px;
  height: 88px;
}

.dashboard-switcher {
  position: absolute;
  left: 16px;
  bottom: 14px;
  display: flex;
  align-items: center;
  gap: 6px;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateY(6px);
  transition:
    opacity 180ms ease,
    visibility 180ms ease,
    transform 180ms ease;
}

.dashboard-switcher-zone:hover .dashboard-switcher,
.dashboard-switcher-zone:focus-within .dashboard-switcher {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transform: translateY(0);
}

.dashboard-switcher__button {
  display: grid;
  width: 48px;
  height: 42px;
  padding: 0;
  place-items: center;
  border: 1px solid rgba(71, 173, 236, 0.28);
  border-radius: 4px;
  outline: none !important;
  box-shadow: none !important;
  color: rgba(238, 247, 255, 0.92);
  background: rgba(2, 13, 30, 0.32);
  cursor: pointer;
  font-family: Arial, 'Microsoft YaHei', sans-serif;
  font-size: 34px;
  line-height: 1;
  transition: color 160ms ease, border-color 160ms ease, background-color 160ms ease, transform 160ms ease;
}

.dashboard-switcher__button > span {
  display: block;
  margin-top: -2px;
  font-size: 34px;
  line-height: 1;
}

.dashboard-switcher__button:not(:disabled):hover {
  border-color: rgba(0, 216, 243, 0.66);
  color: #ffffff;
  background: rgba(2, 22, 42, 0.52);
  transform: translateY(-1px);
}

.dashboard-switcher__button:not(:disabled):active {
  transform: translateY(0);
}

.dashboard-switcher__button:disabled {
  border-color: rgba(71, 173, 236, 0.08);
  color: rgba(238, 247, 255, 0.34);
  background: transparent;
  cursor: default;
}

.dashboard-switcher__button:focus-visible {
  outline: 1px solid var(--accent-cyan) !important;
  outline-offset: 2px;
}
</style>
