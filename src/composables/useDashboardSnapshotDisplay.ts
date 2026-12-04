import { computed, inject, ref, watch, type Ref } from 'vue'
import type { DashboardApiError } from '@/api/dashboardSnapshots'
import { buildDashboardSnapshotStatusView, resolveDashboardSnapshotPhase } from '@/utils/dashboardSnapshotStatus'
import { PORTAL_FILTER_RECENT_KEY, type PortalFilterRecentRecorder } from '@/utils/filterRecentHistory'
import type { DashboardSnapshotRefreshOptions } from '@/hooks/useDashboardSnapshot'

interface DashboardSnapshotHandle<T> {
  loading: Ref<boolean>
  data: Ref<T | null>
  error: Ref<DashboardApiError | null>
  warmingRetryCount: Ref<number>
  warmingGiveUpRetries?: number
  retryExhausted?: Ref<boolean>
  lastHttpStatus: Ref<number | null>
  cancelled?: Ref<boolean>
  refreshing?: Ref<boolean>
  refresh: (refreshOptions?: DashboardSnapshotRefreshOptions) => Promise<void>
  retry?: (refreshOptions?: DashboardSnapshotRefreshOptions) => Promise<void>
  cancel?: () => void
}

/**
 * 看板快照的展示状态。
 *
 * 2026-10-21 起不再显示全屏加载进度条：
 *   · 筛选提交后由路由/看板自身的入场动画完成「短暂过渡」；
 *   · 页面框架立即渲染，后端快照到达后由各看板把数据填入；
 *   · 只有加载或刷新失败等需要用户动作的状态才显示提示卡片。
 */
export function useDashboardSnapshotDisplay<T>(
  snapshot: DashboardSnapshotHandle<T>,
  options: {
    enabled: boolean | Ref<boolean>
    hasRows: () => boolean
    /** 默认继承 snapshot 的传输层阈值；自定义快照实现可显式指定。 */
    warmingGiveUpRetries?: number
  },
) {
  const enabled = () => typeof options.enabled === 'boolean' ? options.enabled : options.enabled.value
  const metrics = computed(() => ({
    enabled: enabled(),
    loading: snapshot.loading.value,
    hasData: snapshot.data.value !== null,
    hasRows: options.hasRows(),
    error: snapshot.error.value,
    warmingRetryCount: snapshot.warmingRetryCount.value,
    lastHttpStatus: snapshot.lastHttpStatus.value,
    cancelled: snapshot.cancelled?.value ?? false,
    refreshing: snapshot.refreshing?.value ?? false,
    warmingGiveUpRetries: options.warmingGiveUpRetries ?? snapshot.warmingGiveUpRetries,
    retryExhausted: snapshot.retryExhausted?.value,
  }))
  const phase = computed(() => resolveDashboardSnapshotPhase(metrics.value))
  const dismissed = ref(false)

  const portalFilterRecent = inject<PortalFilterRecentRecorder | null>(PORTAL_FILTER_RECENT_KEY, null)
  let recordedFilterRecent = false

  function maybeRecordFilterRecentSuccess(): void {
    if (!portalFilterRecent || recordedFilterRecent) return
    if (resolveDashboardSnapshotPhase(metrics.value) !== 'ready') return
    recordedFilterRecent = true
    portalFilterRecent.recordSuccess()
  }

  watch(phase, (next, previous) => {
    if (next === 'ready' && previous !== 'ready') {
      dismissed.value = false
      maybeRecordFilterRecentSuccess()
    }
    if (next !== 'ready' && previous === 'ready') {
      // 新一次加载开始，允许后续错误提示重新出现。
      recordedFilterRecent = false
      dismissed.value = false
    }
  }, { immediate: true })

  const status = computed(() => buildDashboardSnapshotStatusView(metrics.value))
  const showBanner = computed(() => enabled() && !dismissed.value && status.value.showBanner)
  /** 页面框架始终渲染；数据到达后由看板自身的响应式数据填充。 */
  const showMainContent = computed(() => true)

  function retryLoading(refreshOptions?: DashboardSnapshotRefreshOptions): void {
    dismissed.value = false
    void (snapshot.retry ?? snapshot.refresh)(refreshOptions)
  }

  function cancelLoading(): void {
    snapshot.cancel?.()
    dismissed.value = false
  }

  function closeLoading(): void {
    snapshot.cancel?.()
    dismissed.value = true
  }

  return { phase, status, showBanner, showMainContent, retryLoading, cancelLoading, closeLoading }
}
