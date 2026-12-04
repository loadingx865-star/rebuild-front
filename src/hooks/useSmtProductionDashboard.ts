import { computed, onActivated, onDeactivated, onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import type { DashboardApiError } from '@/api/dashboardSnapshots'
import { KBN01_SNAPSHOT_WARMUP_MAX_ATTEMPTS } from '@/api/kbn01'
import { createSmtQueryKey, getSmtDataSourceMode, normalizeSmtProductionQuery, createEmptySmtProductionResponse, isSmtSnapshotWarmingMessage } from '@/api/smtProduction'
import { usePollingActivity } from '@/composables/usePollingActivity'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import { DASHBOARD_STALE_BYPASS_RETRY_MS } from '@/config/dashboardRefresh'
import { DEFAULT_DASHBOARD_STALE_SLA_MS } from '@/composables/useDashboardHeaderChrome'
import { SMT_PRODUCTION_REFRESH_INTERVAL } from '@/config/smtProduction'
import { useSmtProductionStore } from '@/store/smtProduction'
import { getAuthSnapshotFromStorage } from '@/store/auth'
import { onAuthCacheSessionChange } from '@/security/authCacheSession'
import { unchangedBackoffDelayMs } from '@/utils/dashboardRefreshBackoff'
import {
  DASHBOARD_POLL_INTERACTION_REFRESH_THROTTLE_MS,
  idlePollDelayMs,
  isIdleDegraded,
  isPageHidden,
  jitterDelayMs,
  resolvePollDelayMs,
} from '@/utils/dashboardPollingPolicy'
import { logPollDecision } from '@/utils/requestDiagnostics'
import type {
  SmtProductionError,
  SmtProductionQuery,
  SmtProductionRefreshMetrics,
  SmtProductionResponse,
} from '@/types/smtProduction'

function emptyRefreshMetrics(): SmtProductionRefreshMetrics {
  return {
    refreshCount: 0,
    requestStartedAt: null,
    requestFinishedAt: null,
    requestDurationMs: null,
    snapshotVersion: null,
    snapshotGeneratedAt: null,
    sourceUpdatedAt: null,
  }
}

function toIsoTime(timestampMs: number): string {
  return new Date(timestampMs).toISOString()
}

function firstTimestamp(...values: Array<string | undefined>): string | null {
  return values.find((value) => typeof value === 'string' && value.length > 0) ?? null
}

function resolveSnapshotGeneratedAt(response: SmtProductionResponse): string | null {
  return firstTimestamp(
    response.snapshotGeneratedAt,
    response.metadata?.snapshotGeneratedAt,
    response.metadata?.generatedAt,
    response.meta.snapshotGeneratedAt,
    response.serverTime,
    response.meta.refreshAt,
  )
}

function toDashboardApiError(storeError: SmtProductionError): DashboardApiError {
  if (storeError.snapshotError) return storeError.snapshotError
  if (storeError.message.includes('DATA_WARMING_UP')) {
    return { code: 'DATA_WARMING_UP', message: storeError.message, status: 503 }
  }
  if (storeError.code === 'ROUTE_NOT_FOUND') {
    return { code: 'ROUTE_NOT_FOUND', message: storeError.message, status: 404 }
  }
  return {
    code: storeError.code,
    message: storeError.message,
    status: storeError.code === 'INVALID_COMBINATION' ? 400 : -1,
  }
}

function resolveSourceUpdatedAt(response: SmtProductionResponse, snapshotGeneratedAt: string | null): string | null {
  return firstTimestamp(
    response.sourceUpdatedAt,
    response.metadata?.sourceUpdatedAt,
    response.meta.sourceUpdatedAt,
    snapshotGeneratedAt ?? undefined,
  )
}

export function useSmtProductionDashboard(
  source: MaybeRefOrGetter<Partial<SmtProductionQuery> | Record<string, string>>,
) {
  const store = useSmtProductionStore()
  const query = computed(() => normalizeSmtProductionQuery(toValue(source)))
  const queryKey = computed(() => createSmtQueryKey(query.value))
  const sourceMode = computed(() => getSmtDataSourceMode())
  const refreshMetricsState = ref<SmtProductionRefreshMetrics>(emptyRefreshMetrics())
  const clock = ref(Date.now())
  const requestError = ref<SmtProductionError | null>(null)
  const warmingRetryCount = ref(0)
  const warmingError = ref<DashboardApiError | null>(null)
  const lastHttpStatus = ref<number | null>(null)
  const cancelled = ref(false)
  const cancelledResponse = ref<SmtProductionResponse | null>(null)
  const sessionRevision = ref(0)
  const isSessionCurrent = ref(true)
  const consumerId = Symbol('smt-dashboard')
  let activeLoadQuery: SmtProductionQuery | null = null
  let localLoad: Promise<SmtProductionResponse | null> | null = null

  let refreshTimer: ReturnType<typeof setTimeout> | null = null
  let ageTimer: ReturnType<typeof setInterval> | null = null
  let queryGeneration = 0
  let disposed = false
  let lifecycleActive = true
  let transientFailureStreak = 0
  let unchangedStreak = 0
  let lastStaleBypassAt = 0
  let staleBypassRetryMs = 0
  let serverRetryNotBeforeAt = 0
  let pageHidden = isPageHidden()
  let lastActivityAtMs = Date.now()
  let lastInteractionRefreshAtMs = 0
  const pollIntervalMs = ref(0)
  const pollReason = ref('idle')
  const staleSlaMs = Math.max(DEFAULT_DASHBOARD_STALE_SLA_MS, SMT_PRODUCTION_REFRESH_INTERVAL * 2 + 5_000)

  const clearRefreshTimer = () => {
    if (refreshTimer !== null) {
      clearTimeout(refreshTimer)
      refreshTimer = null
    }
  }

  const resetRefreshMetrics = () => {
    refreshMetricsState.value = emptyRefreshMetrics()
    unchangedStreak = 0
    lastStaleBypassAt = 0
    clock.value = Date.now()
  }

  const startRequest = (): number => {
    const startedAtMs = Date.now()
    refreshMetricsState.value = {
      ...refreshMetricsState.value,
      refreshCount: refreshMetricsState.value.refreshCount + 1,
      requestStartedAt: toIsoTime(startedAtMs),
      requestFinishedAt: null,
      requestDurationMs: null,
    }
    clock.value = startedAtMs
    return startedAtMs
  }

  const finishRequest = (startedAtMs: number, response: SmtProductionResponse | null) => {
    const finishedAtMs = Date.now()
    const nextMetrics: SmtProductionRefreshMetrics = {
      ...refreshMetricsState.value,
      requestFinishedAt: toIsoTime(finishedAtMs),
      requestDurationMs: Math.max(0, finishedAtMs - startedAtMs),
    }

    if (response) {
      const snapshotGeneratedAt = resolveSnapshotGeneratedAt(response)
      nextMetrics.snapshotVersion = response.snapshotVersion ?? null
      nextMetrics.snapshotGeneratedAt = snapshotGeneratedAt
      nextMetrics.sourceUpdatedAt = resolveSourceUpdatedAt(response, snapshotGeneratedAt)
    }

    refreshMetricsState.value = nextMetrics
    clock.value = finishedAtMs
  }

  const clearAgeTimer = () => {
    if (ageTimer !== null) {
      clearInterval(ageTimer)
      ageTimer = null
    }
  }

  function maybeForceStaleRefresh(): void {
    if (disposed || pageHidden || !lifecycleActive || cancelled.value || loading.value) return
    const sourceUpdatedAt = refreshMetricsState.value.sourceUpdatedAt
    const sourceUpdatedAtMs = sourceUpdatedAt ? Date.parse(sourceUpdatedAt) : Number.NaN
    if (!Number.isFinite(sourceUpdatedAtMs)) return
    if (Date.now() - sourceUpdatedAtMs <= staleSlaMs) return
    if (staleBypassRetryMs === 0) {
      staleBypassRetryMs = jitterDelayMs(DASHBOARD_STALE_BYPASS_RETRY_MS, Math.random)
    }
    if (Date.now() - lastStaleBypassAt < staleBypassRetryMs) return
    lastStaleBypassAt = Date.now()
    clearRefreshTimer()
    void loadQuery(query.value, queryGeneration, true)
  }

  const startAgeTimer = () => {
    clearAgeTimer()
    if (!lifecycleActive || pageHidden || sourceMode.value !== 'api') return
    ageTimer = setInterval(() => {
      clock.value = Date.now()
      maybeForceStaleRefresh()
    }, 1_000)
  }

  const scheduleNextRefresh = (generation: number) => {
    clearRefreshTimer()
    if (disposed || pageHidden || !lifecycleActive || sourceMode.value !== 'api') return
    const loadError = store.errorsByKey[queryKey.value] ?? requestError.value
    if (loadError && !loadError.retryable) return
    transientFailureStreak = loadError ? transientFailureStreak + 1 : 0
    const idleMs = Math.max(0, Date.now() - lastActivityAtMs)
    const retryAfterMs = loadError?.snapshotError?.retryAfterMs ?? 0
    if (retryAfterMs > 0) {
      serverRetryNotBeforeAt = Math.max(serverRetryNotBeforeAt, Date.now() + retryAfterMs)
    }
    const decision = resolvePollDelayMs({
      baseMs: SMT_PRODUCTION_REFRESH_INTERVAL * Math.min(Math.max(1, transientFailureStreak), 6),
      minimumMs: retryAfterMs,
      unchangedDelayMs: unchangedBackoffDelayMs(unchangedStreak),
      idleDelayMs: idlePollDelayMs(idleMs),
    })
    pollIntervalMs.value = decision.delayMs
    pollReason.value = decision.reason
    logPollDecision('smt production', decision, { unchangedStreak, idleMs })

    refreshTimer = setTimeout(() => {
      refreshTimer = null
      if (disposed || pageHidden || generation !== queryGeneration) return
      // 常规轮询走 ETag 条件请求，允许后端 304；只有重试/过期补拉才 force。
      void loadQuery(query.value, generation, false)
    }, decision.delayMs)
  }

  const loadQuery = async (
    nextQuery: SmtProductionQuery,
    generation: number,
    force: boolean,
  ): Promise<SmtProductionResponse | null> => {
    if (disposed || !lifecycleActive || !isSessionCurrent.value || cancelled.value || generation !== queryGeneration) return null
    if (localLoad) return localLoad

    const isApi = sourceMode.value === 'api'
    const startedAtMs = isApi ? startRequest() : null
    let response: SmtProductionResponse | null = null

    if (isApi) {
      warmingRetryCount.value = 0
      warmingError.value = null
      lastHttpStatus.value = null
    }

    const loadOptions = isApi
      ? {
          force,
          onWarmupAttempt: (attempt: number) => {
            if (disposed || generation !== queryGeneration) return
            warmingRetryCount.value = attempt
            warmingError.value = {
              code: 'DATA_WARMING_UP',
              message: 'KBN-01D 快照正在预热，正在自动重试…',
              status: 503,
            }
            lastHttpStatus.value = 503
          },
        }
      : { force }

    try {
      activeLoadQuery = nextQuery
      const task = store.load(nextQuery, { ...loadOptions, consumerId })
      localLoad = task
      response = await task
      if (localLoad === task) localLoad = null
      if (!response && generation === queryGeneration) warmingError.value = null
      if (response && isApi && !disposed && generation === queryGeneration) {
        warmingError.value = null
        warmingRetryCount.value = 0
        lastHttpStatus.value = null
        // 304 / 未变化：交给统一退避策略；有新快照则视为活跃并回到基础间隔。
        unchangedStreak = response.notModified ? unchangedStreak + 1 : 0
        if (!response.notModified) {
          lastActivityAtMs = Date.now()
          serverRetryNotBeforeAt = 0
        }
      } else if (isApi && !disposed && generation === queryGeneration) {
        unchangedStreak = 0
      }
      return response
    } catch (error: unknown) {
      if (!disposed && generation === queryGeneration) {
        requestError.value = {
          code: 'NETWORK_ERROR',
          message: error instanceof Error ? error.message : '看板数据加载失败',
          retryable: true,
        }
      }
      return null
    } finally {
      if (isApi && startedAtMs !== null && !disposed && generation === queryGeneration && !cancelled.value) {
        finishRequest(startedAtMs, response)
        scheduleNextRefresh(generation)
      }
    }
  }

  function releaseLoad(): void {
    if (activeLoadQuery) store.cancelLoad(activeLoadQuery, consumerId)
    activeLoadQuery = null
    localLoad = null
  }

  const unsubscribeSession = onAuthCacheSessionChange(() => {
    releaseLoad()
    queryGeneration += 1
    clearRefreshTimer()
    clearAgeTimer()
    isSessionCurrent.value = false
    sessionRevision.value += 1
    cancelledResponse.value = null
    cancelled.value = false
    requestError.value = null
    warmingRetryCount.value = 0
    warmingError.value = null
    lastHttpStatus.value = null
    resetRefreshMetrics()
    const generation = queryGeneration
    void Promise.resolve().then(() => {
      if (disposed || pageHidden || !lifecycleActive || generation !== queryGeneration || !getAuthSnapshotFromStorage().token) return
      isSessionCurrent.value = true
      startAgeTimer()
      void loadQuery(query.value, generation, false)
    })
  })

  watch(
    query,
    (nextQuery) => {
      releaseLoad()
      clearRefreshTimer()
      queryGeneration += 1
      transientFailureStreak = 0
      isSessionCurrent.value = true
      cancelled.value = false
      cancelledResponse.value = null
      resetRefreshMetrics()
      requestError.value = null
      warmingRetryCount.value = 0
      warmingError.value = null
      lastHttpStatus.value = null
      lastActivityAtMs = Date.now()
      if (pageHidden) return
      startAgeTimer()
      void loadQuery(nextQuery, queryGeneration, false)
    },
    { immediate: true, deep: true, flush: 'sync' },
  )

  const stopPolling = () => {
    lifecycleActive = false
    releaseLoad()
    queryGeneration += 1
    clearRefreshTimer()
    clearAgeTimer()
  }

  const resumePolling = () => {
    const wasInactive = !lifecycleActive
    lifecycleActive = true
    if (disposed || pageHidden || sourceMode.value !== 'api') return
    startAgeTimer()
    if (wasInactive && !cancelled.value) {
      if (!isSessionCurrent.value && getAuthSnapshotFromStorage().token) isSessionCurrent.value = true
      void loadQuery(query.value, queryGeneration, true)
    }
  }

  startAgeTimer()

  onActivated(resumePolling)
  onDeactivated(stopPolling)

  usePollingActivity({
    onHidden: () => {
      pageHidden = true
      // 隐藏页不再继续预热/轮询；中止本 hook 的消费者，让后端刷新任务继续跑。
      releaseLoad()
      queryGeneration += 1
      clearRefreshTimer()
      clearAgeTimer()
      pollIntervalMs.value = 0
      pollReason.value = 'paused'
      logPollDecision('smt production', {
        delayMs: 0,
        baseDelayMs: SMT_PRODUCTION_REFRESH_INTERVAL,
        unchangedDelayMs: 0,
        idleDelayMs: 0,
        minimumDelayMs: 0,
        reason: 'paused',
        paused: true,
      }, { unchangedStreak })
    },
    onVisible: () => {
      pageHidden = false
      lastActivityAtMs = Date.now()
      if (disposed || !lifecycleActive || sourceMode.value !== 'api' || cancelled.value) return
      const loadError = store.errorsByKey[queryKey.value] ?? requestError.value
      if (loadError?.retryable === false) return
      const serverWaitMs = Math.max(0, serverRetryNotBeforeAt - Date.now())
      if (serverWaitMs > 0) {
        // 服务端 Retry-After 优先于“恢复可见立即补拉”。
        clearRefreshTimer()
        const generation = queryGeneration
        refreshTimer = setTimeout(() => {
          refreshTimer = null
          if (disposed || pageHidden || generation !== queryGeneration) return
          void loadQuery(query.value, generation, true)
        }, serverWaitMs)
        return
      }
      if (!isSessionCurrent.value && getAuthSnapshotFromStorage().token) isSessionCurrent.value = true
      clearRefreshTimer()
      startAgeTimer()
      void loadQuery(query.value, queryGeneration, true)
    },
    onInteraction: () => {
      const nowMs = Date.now()
      const idleMs = Math.max(0, nowMs - lastActivityAtMs)
      const wasIdleDegraded = isIdleDegraded(idleMs)
      lastActivityAtMs = nowMs
      if (!wasIdleDegraded
        || pageHidden
        || disposed
        || !lifecycleActive
        || sourceMode.value !== 'api'
        || cancelled.value
        || store.loadingByKey[queryKey.value]) return
      if (serverRetryNotBeforeAt > nowMs) return
      if (nowMs - lastInteractionRefreshAtMs < DASHBOARD_POLL_INTERACTION_REFRESH_THROTTLE_MS) return
      lastInteractionRefreshAtMs = nowMs
      clearRefreshTimer()
      void loadQuery(query.value, queryGeneration, false)
    },
  })

  onScopeDispose(() => {
    disposed = true
    unsubscribeSession()
    stopPolling()
  })

  const response = computed(() => !isSessionCurrent.value ? null : cancelled.value ? cancelledResponse.value : store.snapshots[queryKey.value] ?? null)
  const rawError = computed(() => store.errorsByKey[queryKey.value] ?? requestError.value)
  const isSnapshotWarming = computed(() => {
    if (warmingError.value) return true
    if (loading.value && warmingRetryCount.value > 0) return true
    return isSmtSnapshotWarmingMessage(rawError.value?.message)
  })
  const error = computed(() => {
    if (isSnapshotWarming.value) return null
    return rawError.value
  })
  const placeholderResponse = computed(() => {
    // Prepare the real layout during the first request, without publishing a snapshot or
    // advancing freshness. Keep this view-only shell through warming/cancellation/errors.
    if (sourceMode.value !== 'api' || !isSessionCurrent.value) return null
    try {
      return createEmptySmtProductionResponse(query.value)
    } catch {
      return null
    }
  })
  const viewResponse = computed(() => response.value ?? placeholderResponse.value)
  const loading = computed(() => isSessionCurrent.value && !cancelled.value && (store.loadingByKey[queryKey.value] ?? false))
  const refreshMetrics = computed(() => {
    void clock.value
    const sourceUpdatedAt = refreshMetricsState.value.sourceUpdatedAt
    const sourceUpdatedAtMs = sourceUpdatedAt ? Date.parse(sourceUpdatedAt) : Number.NaN
    const dataAgeMs = Number.isFinite(sourceUpdatedAtMs) ? Math.max(0, Date.now() - sourceUpdatedAtMs) : null
    return { ...refreshMetricsState.value, dataAgeMs }
  })

  const displayError = computed<DashboardApiError | null>(() => {
    if (cancelled.value) {
      return {
        code: 'LOAD_CANCELLED',
        message: '已取消本次加载',
        status: 0,
      }
    }
    if (isSnapshotWarming.value && !response.value) {
      return warmingError.value ?? {
        code: 'DATA_WARMING_UP',
        message: 'KBN-01D 快照正在预热，后台正在从 Oracle 刷新数据…',
        status: 503,
      }
    }
    if (loading.value && warmingError.value) return warmingError.value
    const storeError = error.value
    return storeError ? toDashboardApiError(storeError) : null
  })

  function cancelLoading(): void {
    cancelledResponse.value = response.value
    cancelled.value = true
    releaseLoad()
    clearRefreshTimer()
    queryGeneration += 1
    requestError.value = null
    warmingRetryCount.value = 0
    warmingError.value = null
    lastHttpStatus.value = null
  }

  function retry() {
    releaseLoad()
    isSessionCurrent.value = true
    cancelled.value = false
    cancelledResponse.value = null
    clearRefreshTimer()
    queryGeneration += 1
    transientFailureStreak = 0
    requestError.value = null
    warmingRetryCount.value = 0
    warmingError.value = null
    lastHttpStatus.value = null
    startAgeTimer()
    return loadQuery(query.value, queryGeneration, true)
  }

  const snapshotDisplay = useDashboardSnapshotDisplay(
    {
      loading,
      data: response,
      error: displayError,
      warmingRetryCount,
      lastHttpStatus,
      cancelled,
      refresh: async () => {
        await retry()
      },
      cancel: cancelLoading,
    },
    {
      enabled: computed(() => sourceMode.value === 'api'),
      warmingGiveUpRetries: KBN01_SNAPSHOT_WARMUP_MAX_ATTEMPTS,
      hasRows: () => Boolean(response.value),
    },
  )

  return {
    query,
    scopeKey: computed(() => JSON.stringify([sessionRevision.value, queryKey.value])),
    sessionRevision,
    isSessionCurrent,
    cancelled,
    response: viewResponse,
    snapshotResponse: response,
    isSnapshotWarming,
    profile: computed(() => viewResponse.value?.context.profile ?? null),
    dataProfile: computed(() => viewResponse.value?.baseline ?? null),
    regions: computed(() => viewResponse.value?.regions ?? null),
    error,
    loading,
    isApiMode: computed(() => sourceMode.value === 'api'),
    refreshMetrics,
    stale: computed(() => response.value?.meta.stale ?? false),
    degraded: computed(() => response.value?.meta.degraded ?? false),
    warnings: computed(() => response.value?.meta.warnings ?? []),
    warmingRetryCount,
    pollIntervalMs,
    pollReason,
    snapshotDisplay,
    retry,
    cancelLoading,
  }
}
