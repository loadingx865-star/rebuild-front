import { computed, toValue, type MaybeRefOrGetter, type Ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { exitDisplayFullscreen } from '@/utils/displayFullscreen'
import {
  formatDashboardLoadDate,
  formatDashboardLoadTime,
  splitDashboardLoadDateLabel,
} from '@/utils/formatDashboardLoadTime'

/**
 * 看板快照默认时效阈值（4 分钟）。
 *
 * 跨过该阈值时，`useDashboardSnapshot` 会主动补发一次不带 ETag 的快照请求，
 * 提醒后端尽快回源刷新。SMT 扣料看板对时效要求更高，单独使用 2 分钟阈值
 * （见 `KBN04_SNAPSHOT_SLA_MS`）。
 */
export const DEFAULT_DASHBOARD_STALE_SLA_MS = 4 * 60_000

export interface UseDashboardHeaderChromeOptions {
  apiMode: boolean
  apiSnapshot?: ReturnType<typeof useDashboardSnapshot<unknown>>
  localLoadedAt?: Ref<string | null>
  staleSlaMs?: number
  staleOverride?: MaybeRefOrGetter<boolean>
}

export function applyDashboardSourceUpdatedAt(
  target: Ref<string | null>,
  sourceUpdatedAt?: string | null,
): void {
  const trimmed = typeof sourceUpdatedAt === 'string' ? sourceUpdatedAt.trim() : ''
  target.value = trimmed || new Date().toISOString()
}

export function useDashboardHeaderChrome(options: UseDashboardHeaderChromeOptions) {
  const route = useRoute()
  const router = useRouter()
  const staleSlaMs = options.staleSlaMs ?? DEFAULT_DASHBOARD_STALE_SLA_MS

  const showExitFullscreen = computed(() => Boolean(route.meta.directDashboard))

  async function exitToPortal(): Promise<void> {
    await exitDisplayFullscreen()
    await router.push('/dashboards')
  }

  const loadedAtSource = computed(() => {
    if (options.apiMode && options.apiSnapshot) {
      return options.apiSnapshot.lastUpdatedAt.value
        ?? options.localLoadedAt?.value
        ?? null
    }
    return options.localLoadedAt?.value ?? null
  })

  const dataLoadedDateParts = computed(() => splitDashboardLoadDateLabel(
    formatDashboardLoadDate(loadedAtSource.value),
  ))
  const dataLoadedTimeLabel = computed(() => formatDashboardLoadTime(loadedAtSource.value))
  const dataLoadedStale = computed(() => {
    if (options.staleOverride !== undefined) return Boolean(toValue(options.staleOverride))
    return options.apiMode && options.apiSnapshot ? options.apiSnapshot.stale.value : false
  })
  const staleMinutesLabel = computed(() => Math.round(staleSlaMs / 60_000))

  return {
    showExitFullscreen,
    exitToPortal,
    loadedAtSource,
    dataLoadedDateParts,
    dataLoadedTimeLabel,
    dataLoadedStale,
    staleMinutesLabel,
  }
}
