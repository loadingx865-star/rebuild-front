import {
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  toValue,
  watch,
  computed,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue'
import {
  isSnapshotRetryable,
  isTransientSnapshotHttpError,
  type DashboardApiError,
  type DashboardSnapshotResult,
} from '@/api/dashboardSnapshots'
import { DEFAULT_DASHBOARD_STALE_SLA_MS } from '@/composables/useDashboardHeaderChrome'
import { DASHBOARD_SNAPSHOT_MAX_WARMING_RETRIES, DASHBOARD_SNAPSHOT_REFRESH_MS, DASHBOARD_STALE_BYPASS_RETRY_MS } from '@/config/dashboardRefresh'
import {
  DEFAULT_SNAPSHOT_RETRY_BUDGET_MS,
  scheduleBrowserSafeTimeout,
  snapshotRetryBudgetExpired,
  snapshotRetryDelayMs,
} from '@/utils/dashboardSnapshotRetry'
import { unchangedBackoffDelayMs } from '@/utils/dashboardRefreshBackoff'
import {
  DASHBOARD_POLL_INTERACTION_EVENTS,
  DASHBOARD_POLL_INTERACTION_REFRESH_THROTTLE_MS,
  idlePollDelayMs,
  isIdleDegraded,
  isPageHidden,
  jitterDelayMs,
  resolvePollDelayMs,
  transientFailureDelayMs,
} from '@/utils/dashboardPollingPolicy'
import { logPollDecision } from '@/utils/requestDiagnostics'

const TRANSIENT_ERROR_REFRESH_BASE_MS = DASHBOARD_SNAPSHOT_REFRESH_MS
const TRANSIENT_ERROR_REFRESH_MAX_MS = 60_000
/** 404/422 可能来自路由 scope 发布窗口；终止轮询后仍按该冷却时间自动恢复一次。 */
const TERMINAL_ERROR_RESUME_MS = 5 * 60_000

export type DashboardSnapshotRefreshOptions = {
  bypassCache?: boolean
  signal?: AbortSignal
}

interface UseDashboardSnapshotOptions<T> {
  enabled: boolean | Ref<boolean>
  refreshMs?: number
  warmingRetryMs?: number
  maxWarmingRetries?: number
  maxRetryElapsedMs?: number
  retryRandom?: () => number
  /** Jitter source for normal/idle cadence; defaults to Math.random. */
  pollRandom?: () => number
  staleSlaMs?: number
  getSourceUpdatedAt?: (data: T) => string | undefined
  scopeKey?: MaybeRefOrGetter<string>
}

export function useDashboardSnapshot<T>(
  loader: (refreshOptions?: DashboardSnapshotRefreshOptions) => Promise<DashboardSnapshotResult<T>>,
  options: UseDashboardSnapshotOptions<T>,
) {
  const data = ref<T | null>(null)
  const error = ref<DashboardApiError | null>(null)
  const loading = ref(false)
  const cancelled = ref(false)
  const refreshing = ref(false)
  const lastUpdatedAt = ref<string | null>(null)
  const warmingRetryCount = ref(0)
  const retryExhausted = ref(false)
  const refreshCount = ref(0)
  const lastHttpStatus = ref<number | null>(null)
  const pollIntervalMs = ref(0)
  const pollReason = ref('idle')
  const now = ref(Date.now())
  let cancelRefreshTimer: (() => void) | undefined
  let terminalResumeTimer: ReturnType<typeof window.setTimeout> | undefined
  let clockTimer: ReturnType<typeof window.setInterval> | undefined
  let requestGeneration = 0
  let activeRequestController: AbortController | undefined
  let warmingRetries = 0
  let retryStartedAtMs: number | null = null
  let lifecycleActive = true
  let refreshInFlight = false
  let pendingRefreshOptions: DashboardSnapshotRefreshOptions | undefined
  let pendingRefreshQueued = false
  let transientFailureStreak = 0
  let unchangedStreak = 0
  let automaticRefreshStopped = false
  let lastActivityAtMs = Date.now()
  let hiddenSinceMs: number | null = isPageHidden() ? Date.now() : null
  let lastInteractionRefreshAtMs = 0
  let serverRetryNotBeforeMs = 0

  // 自适应轮询：数据变化/用户交互保持基础节奏；304 未变化与长时间静止逐步降频；
  // 页面隐藏时暂停定时器，恢复可见立即补拉一次。策略细节见 dashboardPollingPolicy.ts。

  const enabled = () => (typeof options.enabled === 'boolean' ? options.enabled : options.enabled.value)

  const staleSlaMs = options.staleSlaMs ?? DEFAULT_DASHBOARD_STALE_SLA_MS

  const stale = computed(() => {
    if (!lastUpdatedAt.value) return false
    void now.value
    const timestamp = Date.parse(lastUpdatedAt.value)
    return Number.isFinite(timestamp) && Date.now() - timestamp > staleSlaMs
  })

  /**
   * 数据时效兜底（所有看板统一生效）：
   *
   * 跨过 `staleSlaMs`（默认 4 分钟，SMT 扣料为 2 分钟）时立即补发一次
   * `bypassCache` 快照请求。该请求会清掉前端 ETag 缓存并且不携带 `If-None-Match`，
   * 保证后端收到的是一次无条件读请求，从而参与后端的刷新/回源调度。
   *
   * 如果后端仍未产出新快照（`sourceUpdatedAt` 一直不恢复新鲜），前端不会只催一次：
   * 之后每隔 `DASHBOARD_STALE_BYPASS_RETRY_MS` 继续补拉，直到数据恢复新鲜。
   * 原先 Feeder / 贴片头 / 贴片头-HMI 三个看板各自 watch(stale)，这里上提后
   * 所有使用本 hook 的看板行为一致，避免遗漏。
   */
  let lastStaleBypassAtMs: number | null = null
  let staleBypassRetryMs = 0
  function staleBypassIntervalMs(): number {
    if (staleBypassRetryMs === 0) {
      staleBypassRetryMs = jitterDelayMs(
        DASHBOARD_STALE_BYPASS_RETRY_MS,
        options.pollRandom ?? Math.random,
      )
    }
    return staleBypassRetryMs
  }
  function requestStaleBypassIfDue(): void {
    if (!stale.value || !enabled() || cancelled.value || automaticRefreshStopped || refreshInFlight) return
    // 隐藏页不催刷新：后端快照会继续推进，恢复可见时立即补拉即可。
    if (isPageHidden()) return
    // 已在预热重试链路上时不再叠加一次 bypass，避免打乱后端建议的重试节奏。
    if (warmingRetryCount.value > 0 || isSnapshotRetryable(error.value)) return
    const nowMs = Date.now()
    if (lastStaleBypassAtMs !== null && nowMs - lastStaleBypassAtMs < staleBypassIntervalMs()) return
    lastStaleBypassAtMs = nowMs
    void refresh({ bypassCache: true })
  }
  watch(stale, (isStale) => {
    if (!isStale) {
      lastStaleBypassAtMs = null
      return
    }
    requestStaleBypassIfDue()
  })

  function resolveScopeKey(): string {
    return options.scopeKey === undefined ? '' : String(toValue(options.scopeKey) ?? '')
  }

  function clearTimer(): void {
    if (cancelRefreshTimer !== undefined) {
      cancelRefreshTimer()
      cancelRefreshTimer = undefined
    }
  }

  function clearClock(): void {
    if (clockTimer) {
      window.clearInterval(clockTimer)
      clockTimer = undefined
    }
  }

  function clearTerminalResume(): void {
    if (terminalResumeTimer !== undefined) {
      window.clearTimeout(terminalResumeTimer)
      terminalResumeTimer = undefined
    }
  }

  /**
   * A 404/422 during a route-scope publication used to stop polling forever. Retry once after a
   * bounded cooldown so an open dashboard can recover without a manual reload.
   */
  function scheduleTerminalResume(): void {
    if (terminalResumeTimer !== undefined) return
    const resumeDelayMs = jitterDelayMs(
      TERMINAL_ERROR_RESUME_MS,
      options.pollRandom ?? Math.random,
    )
    terminalResumeTimer = window.setTimeout(() => {
      terminalResumeTimer = undefined
      if (cancelled.value || !enabled() || !lifecycleActive || isPageHidden()) return
      automaticRefreshStopped = false
      void refresh()
    }, resumeDelayMs)
  }

  function clearVisibleSnapshot(): void {
    data.value = null
    error.value = null
    refreshing.value = false
    lastUpdatedAt.value = null
  }

  function resetRetryState(resetTransientFailures = true): void {
    retryStartedAtMs = null
    warmingRetries = 0
    warmingRetryCount.value = 0
    retryExhausted.value = false
    if (resetTransientFailures) transientFailureStreak = 0
  }

  function cancel(): void {
    cancelled.value = true
    invalidateInFlight()
    error.value = {
      code: 'LOAD_CANCELLED',
      message: '已取消本次加载',
      status: 0,
    }
    loading.value = false
    refreshing.value = false
  }

  function invalidateInFlight(): void {
    requestGeneration += 1
    activeRequestController?.abort()
    activeRequestController = undefined
    clearTimer()
    clearTerminalResume()
    resetRetryState()
    unchangedStreak = 0
    lastStaleBypassAtMs = null
    loading.value = false
    refreshInFlight = false
    pendingRefreshQueued = false
    pendingRefreshOptions = undefined
  }

  function schedule(delay: number, callback: () => void = () => {
    void refresh()
  }): void {
    clearTimer()
    if (!enabled() || !lifecycleActive) return
    if (isPageHidden()) {
      pollIntervalMs.value = 0
      pollReason.value = 'paused'
      logPollDecision('dashboard snapshot', {
        delayMs: 0,
        baseDelayMs: delay,
        unchangedDelayMs: 0,
        idleDelayMs: 0,
        minimumDelayMs: 0,
        reason: 'paused',
        paused: true,
      }, { unchangedStreak, idleMs: Date.now() - lastActivityAtMs })
      return
    }
    const scheduledGeneration = requestGeneration
    cancelRefreshTimer = scheduleBrowserSafeTimeout(
      () => {
        cancelRefreshTimer = undefined
        callback()
      },
      delay,
      {
        setTimeout: (handler, timeoutMs) => window.setTimeout(handler, timeoutMs),
        clearTimeout: (handle) => window.clearTimeout(handle),
        isCancelled: () =>
          scheduledGeneration !== requestGeneration
          || !enabled()
          || !lifecycleActive,
      },
    )
  }

  function scheduleNormalRefresh(minimumDelayMs = 0): void {
    const configuredRefreshMs = options.refreshMs ?? DASHBOARD_SNAPSHOT_REFRESH_MS
    const refreshDelayMs = Number.isFinite(configuredRefreshMs) && configuredRefreshMs >= 0
      ? configuredRefreshMs
      : DASHBOARD_SNAPSHOT_REFRESH_MS
    const minimum = Number.isFinite(minimumDelayMs) && minimumDelayMs >= 0
      ? minimumDelayMs
      : 0
    if (minimum > 0) {
      // 服务端 Retry-After 是最低等待；恢复可见/交互时也不能提前打破。
      serverRetryNotBeforeMs = Math.max(serverRetryNotBeforeMs, Date.now() + minimum)
    }
    const idleMs = Math.max(0, Date.now() - lastActivityAtMs)
    const decision = resolvePollDelayMs({
      baseMs: refreshDelayMs,
      minimumMs: minimum,
      unchangedDelayMs: unchangedBackoffDelayMs(unchangedStreak),
      idleDelayMs: idlePollDelayMs(idleMs),
      random: options.pollRandom ?? Math.random,
    })
    pollIntervalMs.value = decision.delayMs
    pollReason.value = decision.reason
    logPollDecision('dashboard snapshot', decision, { unchangedStreak, idleMs })
    schedule(decision.delayMs)
  }

  function scheduleAfterSnapshotFailure(error: DashboardApiError | null): void {
    if (error && isTransientSnapshotHttpError(error) && !isSnapshotRetryable(error)) {
      transientFailureStreak += 1
      const backoffMs = transientFailureDelayMs(
        transientFailureStreak,
        TRANSIENT_ERROR_REFRESH_BASE_MS,
        TRANSIENT_ERROR_REFRESH_MAX_MS,
        error.retryAfterMs,
        options.pollRandom ?? Math.random,
      )
      if (typeof error.retryAfterMs === 'number' && error.retryAfterMs > 0) {
        serverRetryNotBeforeMs = Math.max(serverRetryNotBeforeMs, Date.now() + error.retryAfterMs)
      }
      schedule(backoffMs)
      return
    }
    transientFailureStreak = 0
    // Terminal HTTP errors require user recovery; 5xx and unknown transport failures are
    // handled by the transient branch above. A route-scope publication can still surface as
    // 404/422 briefly, so those two resume automatically after a bounded cooldown.
    if (error && !isSnapshotRetryable(error) && error.status !== 429) {
      automaticRefreshStopped = true
      if (error.status === 404 || error.status === 422) scheduleTerminalResume()
      return
    }
    scheduleNormalRefresh(error?.retryAfterMs)
  }

  function scheduleRetryWithinBudget(
    retryDelayMs: number,
    startedAtMs: number,
    maxElapsedMs: number,
  ): void {
    const nowMs = Date.now()
    if (snapshotRetryBudgetExpired(startedAtMs, nowMs, maxElapsedMs)) {
      retryExhausted.value = true
      scheduleNormalRefresh(retryDelayMs)
      return
    }
    const elapsedMs = Math.max(0, nowMs - startedAtMs)
    const remainingMs = Math.max(0, maxElapsedMs - elapsedMs)
    const retryScheduledAtMs = nowMs
    schedule(Math.min(retryDelayMs, remainingMs), () => {
      if (snapshotRetryBudgetExpired(startedAtMs, Date.now(), maxElapsedMs)) {
        retryExhausted.value = true
        const retryWaitElapsedMs = Math.max(0, Date.now() - retryScheduledAtMs)
        scheduleNormalRefresh(Math.max(0, retryDelayMs - retryWaitElapsedMs))
        return
      }
      void refresh()
    })
  }

  function maxWarmingRetries(): number {
    const configured = options.maxWarmingRetries
    if (configured === undefined) return DASHBOARD_SNAPSHOT_MAX_WARMING_RETRIES
    if (!Number.isFinite(configured) || configured < 0) return 0
    return Math.floor(configured)
  }

  async function refresh(refreshOptions?: DashboardSnapshotRefreshOptions): Promise<void> {
    if (!enabled() || !lifecycleActive) return
    if (refreshInFlight) {
      pendingRefreshQueued = true
      pendingRefreshOptions = refreshOptions
      return
    }

    // Consume a refresh deferred while hidden, and replace any scheduled poll.
    pendingRefreshQueued = false
    pendingRefreshOptions = undefined
    clearTimer()
    refreshInFlight = true
    cancelled.value = false
    const generation = ++requestGeneration
    const controller = new AbortController()
    activeRequestController = controller
    refreshCount.value += 1
    loading.value = true
    let result: DashboardSnapshotResult<T>
    try {
      result = await loader({ ...refreshOptions, signal: controller.signal })
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'Dashboard snapshot request failed'
      if (import.meta.env.DEV) console.error('[dashboard snapshot loader failed]', caught)
      result = {
        status: -1,
        data: null,
        error: { code: 'REQUEST_FAILED', message, status: -1 },
      }
    } finally {
      if (activeRequestController === controller) activeRequestController = undefined
      if (generation === requestGeneration) {
        refreshInFlight = false
      }
    }
    if (generation !== requestGeneration) return
    if (!enabled() || !lifecycleActive) {
      loading.value = false
      return
    }

    lastHttpStatus.value = result.status > 0 ? result.status : result.error?.status ?? null
    refreshing.value = Boolean(result.refreshing)
    if (result.data !== null) {
      data.value = result.data
      error.value = null
      resetRetryState()
      // 200/304 都代表服务端已不再限制本次读取。
      serverRetryNotBeforeMs = 0
      const previousSourceUpdatedAt = lastUpdatedAt.value
      // 304 复用旧正文；源时间响应头可随后台刷新推进，优先使用本次响应的时间。
      const sourceUpdatedAt = result.status === 304
        ? result.sourceUpdatedAt || options.getSourceUpdatedAt?.(result.data)
        : options.getSourceUpdatedAt?.(result.data) || result.sourceUpdatedAt
      if (sourceUpdatedAt) lastUpdatedAt.value = sourceUpdatedAt
      if (
        import.meta.env.DEV
        && refreshOptions?.bypassCache
        && previousSourceUpdatedAt
        && sourceUpdatedAt === previousSourceUpdatedAt
      ) {
        // 前端已按 stale SLA 发出无条件补拉，但后端仍返回同一份快照：数据未更新在服务端。
        console.warn('[dashboard snapshot] stale bypass returned unchanged sourceUpdatedAt', {
          sourceUpdatedAt,
          status: result.status,
        })
      }
      if (result.notModified) {
        unchangedStreak += 1
        // 304/未变化：由统一策略退避到 30s/60s（含抖动），不重置空闲计时。
        scheduleNormalRefresh()
      } else {
        unchangedStreak = 0
        // 新快照到达视为活跃，长时间无交互的降频立即回到基础节奏。
        lastActivityAtMs = Date.now()
        scheduleNormalRefresh()
      }
    } else {
      error.value = result.error
      const retryableError = result.error
      if (retryableError && isSnapshotRetryable(retryableError)) {
        retryStartedAtMs ??= Date.now()
        const maxElapsedMs = options.maxRetryElapsedMs ?? DEFAULT_SNAPSHOT_RETRY_BUDGET_MS
        const withinBudget = !snapshotRetryBudgetExpired(retryStartedAtMs, Date.now(), maxElapsedMs)
        if (withinBudget && warmingRetries < maxWarmingRetries()) {
          const retryDelayMs = snapshotRetryDelayMs(
            retryableError,
            warmingRetries,
            options.retryRandom,
            options.warmingRetryMs,
          )
          warmingRetries += 1
          warmingRetryCount.value = warmingRetries
          scheduleRetryWithinBudget(retryDelayMs, retryStartedAtMs, maxElapsedMs)
        } else {
          retryExhausted.value = true
          scheduleAfterSnapshotFailure(retryableError)
        }
      } else {
        resetRetryState(false)
        scheduleAfterSnapshotFailure(retryableError)
      }
    }
    loading.value = false

    if (pendingRefreshQueued && enabled() && lifecycleActive) {
      pendingRefreshQueued = false
      const queuedOptions = pendingRefreshOptions
      pendingRefreshOptions = undefined
      void refresh(queuedOptions)
    }
  }

  async function retry(refreshOptions?: DashboardSnapshotRefreshOptions): Promise<void> {
    clearTimer()
    clearTerminalResume()
    resetRetryState()
    cancelled.value = false
    automaticRefreshStopped = false
    await refresh(refreshOptions)
  }

  function stop(): void {
    invalidateInFlight()
    clearTerminalResume()
    clearClock()
    pendingRefreshQueued = false
    pendingRefreshOptions = undefined
    refreshInFlight = false
  }

  function start(): void {
    stop()
    cancelled.value = false
    automaticRefreshStopped = false
    if (!enabled() || !lifecycleActive) return
    clockTimer = window.setInterval(() => {
      now.value = Date.now()
      // 数据持续过期时，按冷却间隔再次提醒后端；stale 变回 false 后自动停止。
      requestStaleBypassIfDue()
    }, 1000)
    if (isPageHidden()) {
      hiddenSinceMs ??= Date.now()
      pollIntervalMs.value = 0
      pollReason.value = 'paused'
      return
    }
    hiddenSinceMs = null
    lastActivityAtMs = Date.now()
    void refresh()
  }

  function deactivate(): void {
    lifecycleActive = false
    invalidateInFlight()
    clearClock()
  }

  function activate(): void {
    const resume = !lifecycleActive
    lifecycleActive = true
    if (resume) start()
  }

  function handleVisibilityChange(): void {
    if (isPageHidden()) {
      // 隐藏页暂停所有定时轮询（含预热重试与 stale 补拉）。后端刷新任务不受影响，
      // 恢复可见时立即补拉一次即可拿到最新快照。
      hiddenSinceMs ??= Date.now()
      clearTimer()
      clearTerminalResume()
      pollIntervalMs.value = 0
      pollReason.value = 'paused'
      logPollDecision('dashboard snapshot', {
        delayMs: 0,
        baseDelayMs: 0,
        unchangedDelayMs: 0,
        idleDelayMs: 0,
        minimumDelayMs: 0,
        reason: 'paused',
        paused: true,
      }, { unchangedStreak })
      return
    }

    const hiddenDurationMs = hiddenSinceMs === null
      ? 0
      : Math.max(0, Date.now() - hiddenSinceMs)
    hiddenSinceMs = null
    // 隐藏期间不应消耗预热重试预算：恢复后仍按剩余预算继续等待后端快照。
    if (hiddenDurationMs > 0 && retryStartedAtMs !== null) {
      retryStartedAtMs += hiddenDurationMs
    }
    lastActivityAtMs = Date.now()
    lastStaleBypassAtMs = null

    // 路由 scope 发布窗口曾返回 404/422；回到前台时立即解除终止状态并补拉，
    // 不必等 5 分钟冷却。
    if (automaticRefreshStopped && (error.value?.status === 404 || error.value?.status === 422)) {
      automaticRefreshStopped = false
      clearTerminalResume()
    }
    if (!lifecycleActive || !enabled() || cancelled.value || automaticRefreshStopped) return
    clearTimer()
    if (refreshInFlight) {
      pendingRefreshQueued = true
      pendingRefreshOptions = undefined
      return
    }
    const serverWaitMs = Math.max(0, serverRetryNotBeforeMs - Date.now())
    if (serverWaitMs > 0) {
      pollIntervalMs.value = serverWaitMs
      pollReason.value = 'retry-after'
      schedule(serverWaitMs)
      return
    }
    void refresh(stale.value ? { bypassCache: true } : undefined)
  }

  function handleInteraction(): void {
    const nowMs = Date.now()
    const idleMs = Math.max(0, nowMs - lastActivityAtMs)
    const wasIdleDegraded = isIdleDegraded(idleMs)
    lastActivityAtMs = nowMs
    if (!wasIdleDegraded
      || isPageHidden()
      || !lifecycleActive
      || !enabled()
      || cancelled.value
      || automaticRefreshStopped
      || refreshInFlight) return
    if (nowMs - lastInteractionRefreshAtMs < DASHBOARD_POLL_INTERACTION_REFRESH_THROTTLE_MS) return
    if (serverRetryNotBeforeMs > nowMs) return
    lastInteractionRefreshAtMs = nowMs
    // 长时间静止后首次交互：立即补一次并恢复基础节奏。
    clearTimer()
    void refresh()
  }

  let activityCleanup: (() => void) | undefined

  function registerPageActivityListeners(): void {
    const cleanups: Array<() => void> = []
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', handleVisibilityChange)
      cleanups.push(() => document.removeEventListener('visibilitychange', handleVisibilityChange))
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      for (const eventName of DASHBOARD_POLL_INTERACTION_EVENTS) {
        window.addEventListener(eventName, handleInteraction, { passive: true, capture: true })
        cleanups.push(() => window.removeEventListener(eventName, handleInteraction, { capture: true }))
      }
    }
    activityCleanup = () => {
      for (const cleanup of cleanups.splice(0)) cleanup()
    }
  }

  watch(() => resolveScopeKey(), (next, prev) => {
    if (next === prev) return
    cancelled.value = false
    automaticRefreshStopped = false
    lastActivityAtMs = Date.now()
    invalidateInFlight()
    clearVisibleSnapshot()
    if (lifecycleActive && enabled() && !isPageHidden()) void refresh()
  }, { flush: 'sync' })

  onMounted(() => {
    registerPageActivityListeners()
    start()
  })
  onUnmounted(() => {
    activityCleanup?.()
    activityCleanup = undefined
    stop()
  })
  onActivated(activate)
  onDeactivated(deactivate)

  return {
    data,
    error,
    loading,
    cancelled,
    refreshing,
    stale,
    lastUpdatedAt,
    warmingRetryCount,
    retryExhausted,
    refreshCount,
    lastHttpStatus,
    pollIntervalMs,
    pollReason,
    warmingGiveUpRetries: maxWarmingRetries(),
    refresh,
    retry,
    cancel,
    start,
    stop,
    activate,
    deactivate,
  }
}
