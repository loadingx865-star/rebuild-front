import {
  formatDashboardSnapshotError,
  isDataWarmingUp,
  isRefreshQueueBusy,
  isSnapshotRetryable,
  type DashboardApiError,
} from '@/api/dashboardSnapshots'
import type { DashboardLoadingMachineSnapshot, LoadingTimelineStep } from '@/utils/dashboardLoadingStateMachine'

export type DashboardSnapshotPhase = 'idle' | 'loading' | 'warming' | 'queue_busy' | 'ready' | 'empty' | 'error' | 'cancelled'

export interface DashboardSnapshotStatusMetrics {
  enabled: boolean
  loading: boolean
  hasData: boolean
  hasRows: boolean
  error: DashboardApiError | null
  warmingRetryCount: number
  lastHttpStatus: number | null
  cancelled?: boolean
  refreshing?: boolean
  retryExhausted?: boolean
  /** 保留给调用方与传输层阈值对齐；展示层不再据此切换失败横幅。 */
  warmingGiveUpRetries?: number
}

export interface DashboardSnapshotStatusView {
  phase: DashboardSnapshotPhase
  title: string
  hint: string
  detail: string
  tone: 'loading' | 'warming' | 'queue' | 'error' | 'empty'
  showRetry: boolean
  showCancel: boolean
  showBanner: boolean
  progress: number
  progressLabel: string
  timeline: LoadingTimelineStep[]
  fadingOut: boolean
}

export function resolveDashboardSnapshotPhase(metrics: DashboardSnapshotStatusMetrics): DashboardSnapshotPhase {
  if (!metrics.enabled) return 'idle'
  if (metrics.cancelled) return 'cancelled'
  if (isDataWarmingUp(metrics.error)) {
    // 202 预热/队列等“后端暂时没有新数据”的状态不弹失败横幅：
    // 保留旧数据，前端继续按服务端建议间隔轮询，直到后端发布新快照。
    return 'warming'
  }
  if (isRefreshQueueBusy(metrics.error)) return 'queue_busy'
  // 其它可重试的后端未就绪状态同样静默等待，不打断现场看板。
  if (isSnapshotRetryable(metrics.error)) return 'warming'
  // A failed refresh must remain visible even when an older snapshot is still
  // available; otherwise `hasData` would mask real terminal errors as ready.
  if (metrics.error) return 'error'
  if (metrics.hasData && metrics.hasRows) return 'ready'
  // An empty but readable snapshot is a valid result. Do not alternate it
  // with `warming` merely because the server reports a background refresh.
  if (metrics.hasData) return 'empty'
  if (metrics.loading) return 'loading'
  return 'loading'
}

export function buildDashboardSnapshotStatusView(
  metrics: DashboardSnapshotStatusMetrics,
  machine?: DashboardLoadingMachineSnapshot,
  options?: { fadingOut?: boolean },
): DashboardSnapshotStatusView {
  const phase = resolveDashboardSnapshotPhase(metrics)
  const progress = machine?.progress ?? (phase === 'empty' || phase === 'error' ? 100 : 0)
  const detail = metrics.error
    ? formatDashboardSnapshotError(metrics.error)
    : ''
  const base = {
    phase,
    hint: machine?.hint ?? '',
    detail,
    progress,
    progressLabel: machine?.label ?? '',
    timeline: machine?.timeline ?? [],
    fadingOut: options?.fadingOut ?? false,
  }
  if (phase === 'idle' || phase === 'ready') {
    return { ...base, title: '', tone: 'loading', showRetry: false, showCancel: false, showBanner: false }
  }
  if (phase === 'loading') {
    // 加载中不再显示全屏进度条：页面框架已渲染，数据到达后直接填充。
    return { ...base, title: '加载中', tone: 'loading', showRetry: false, showCancel: true, showBanner: false }
  }
  if (phase === 'warming') {
    // 预热/排队期间同样不遮挡页面，只在错误状态下才需要用户动作。
    return { ...base, title: '数据准备中', hint: base.hint || '数据正在初始化', tone: 'warming', showRetry: true, showCancel: true, showBanner: false }
  }
  if (phase === 'queue_busy') {
    return { ...base, title: '排队中', detail: detail || 'REFRESH_QUEUE_BUSY', tone: 'queue', showRetry: true, showCancel: false, showBanner: false }
  }
  if (phase === 'cancelled') {
    return {
      ...base,
      title: '已取消加载',
      hint: '已停止本次前台轮询；后台刷新任务可能仍在进行，可稍后重试',
      progress: 100,
      progressLabel: '已取消',
      tone: 'empty',
      showRetry: false,
      showCancel: false,
      showBanner: false,
    }
  }
  if (phase === 'empty') {
    return { ...base, title: '暂无数据', progress: 100, progressLabel: '暂无数据', tone: 'empty', showRetry: false, showCancel: false, showBanner: false }
  }
  return { ...base, title: metrics.hasData ? '刷新失败' : '加载失败', progress: 100, progressLabel: metrics.hasData ? '刷新失败' : '加载失败', tone: 'error', showRetry: true, showCancel: false, showBanner: true }
}
