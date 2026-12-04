import { onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { fetchKbn01Esd } from '@/api/kbn01Esd'
import { SMT_PRODUCTION_REFRESH_INTERVAL } from '@/config/smtProduction'
import { DASHBOARD_STALE_BYPASS_RETRY_MS } from '@/config/dashboardRefresh'
import { DEFAULT_DASHBOARD_STALE_SLA_MS } from '@/composables/useDashboardHeaderChrome'
import { usePollingActivity } from '@/composables/usePollingActivity'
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
import type { Kbn01EsdStatus } from '@/types/kbn01'

/**
 * Independent ESD panel data. It is fetched from its own authenticated endpoint and does not
 * wait for the board snapshot's progressive/complete publication barrier.
 */
export function useKbn01Esd(
  routeId: MaybeRefOrGetter<string | undefined>,
  date: MaybeRefOrGetter<string | undefined>,
  enabled: MaybeRefOrGetter<boolean>,
) {
  const esd = ref<Kbn01EsdStatus | null>(null)
  const error = ref('')
  const loading = ref(false)
  let etag: string | undefined
  let controller: AbortController | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let staleTimer: ReturnType<typeof setInterval> | null = null
  let unchangedStreak = 0
  let errorStreak = 0
  let lastUpdatedAt = 0
  let lastStaleBypassAt = 0
  let staleBypassRetryMs = 0
  let generation = 0
  let disposed = false
  let pageHidden = isPageHidden()
  let lastActivityAtMs = Date.now()
  let lastInteractionRefreshAtMs = 0

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const stopStaleTimer = () => {
    if (staleTimer !== null) {
      clearInterval(staleTimer)
      staleTimer = null
    }
  }

  const schedule = (current: number, minimumDelayMs = 0) => {
    clearTimer()
    if (disposed || pageHidden || !toValue(enabled)) return
    const idleMs = Math.max(0, Date.now() - lastActivityAtMs)
    const decision = resolvePollDelayMs({
      baseMs: SMT_PRODUCTION_REFRESH_INTERVAL * Math.min(Math.max(1, errorStreak), 6),
      minimumMs: minimumDelayMs,
      unchangedDelayMs: unchangedBackoffDelayMs(unchangedStreak),
      idleDelayMs: idlePollDelayMs(idleMs),
    })
    logPollDecision('kbn01 esd', decision, { unchangedStreak, errorStreak, idleMs })
    timer = setTimeout(() => {
      timer = null
      if (disposed || pageHidden || current !== generation) return
      void load(false)
    }, decision.delayMs)
  }

  const startStaleTimer = () => {
    stopStaleTimer()
    if (disposed || pageHidden || !toValue(enabled)) return
    staleTimer = setInterval(() => {
      if (disposed || pageHidden || !toValue(enabled) || loading.value || lastUpdatedAt === 0) return
      if (Date.now() - lastUpdatedAt <= DEFAULT_DASHBOARD_STALE_SLA_MS) return
      if (staleBypassRetryMs === 0) {
        staleBypassRetryMs = jitterDelayMs(DASHBOARD_STALE_BYPASS_RETRY_MS, Math.random)
      }
      if (Date.now() - lastStaleBypassAt < staleBypassRetryMs) return
      lastStaleBypassAt = Date.now()
      // 与通用快照一致：过期后发一次不带 If-None-Match 的补拉。
      clearTimer()
      void load(true)
    }, 1000)
  }

  const load = async (force: boolean): Promise<void> => {
    const current = generation
    const id = toValue(routeId)
    const businessDate = toValue(date)
    if (disposed || !toValue(enabled) || !id) {
      esd.value = null
      return
    }
    if (pageHidden) return
    controller?.abort()
    const pending = new AbortController()
    controller = pending
    loading.value = true
    const result = await fetchKbn01Esd(id, businessDate ?? '', {
      signal: pending.signal,
      ...(force ? {} : etag ? { etag } : {}),
    })
    if (disposed || current !== generation || pending !== controller) return
    loading.value = false
    if (result.data) {
      esd.value = result.data
      error.value = ''
      etag = result.etag
      unchangedStreak = 0
      errorStreak = 0
      lastActivityAtMs = Date.now()
      const finished = result.data.timing?.queryFinishedAt
      const parsedFinished = finished ? Date.parse(finished) : Number.NaN
      lastUpdatedAt = Number.isFinite(parsedFinished) ? parsedFinished : Date.now()
      schedule(current)
    } else if (result.notModified) {
      error.value = ''
      unchangedStreak += 1
      errorStreak = 0
      // 304：与通用快照一致，连续无变化时退避到 30s/60s。
      schedule(current)
    } else if (result.error) {
      error.value = result.error
      unchangedStreak = 0
      errorStreak += 1
      schedule(current)
    } else {
      schedule(current)
    }
  }

  const retry = (): void => {
    void load(true)
  }

  usePollingActivity({
    onHidden: () => {
      pageHidden = true
      clearTimer()
      stopStaleTimer()
      controller?.abort()
      controller = null
      loading.value = false
    },
    onVisible: () => {
      pageHidden = false
      lastActivityAtMs = Date.now()
      lastStaleBypassAt = 0
      if (disposed || !toValue(enabled)) return
      startStaleTimer()
      void load(true)
    },
    onInteraction: () => {
      const nowMs = Date.now()
      const idleMs = Math.max(0, nowMs - lastActivityAtMs)
      const wasIdleDegraded = isIdleDegraded(idleMs)
      lastActivityAtMs = nowMs
      if (!wasIdleDegraded || pageHidden || disposed || loading.value || !toValue(enabled)) return
      if (nowMs - lastInteractionRefreshAtMs < DASHBOARD_POLL_INTERACTION_REFRESH_THROTTLE_MS) return
      lastInteractionRefreshAtMs = nowMs
      clearTimer()
      void load(false)
    },
  })

  watch([routeId, date, enabled], () => {
    generation += 1
    clearTimer()
    controller?.abort()
    controller = null
    esd.value = null
    etag = undefined
    error.value = ''
    unchangedStreak = 0
    errorStreak = 0
    lastUpdatedAt = 0
    lastStaleBypassAt = 0
    lastActivityAtMs = Date.now()
    if (pageHidden) return
    startStaleTimer()
    void load(true)
  }, { immediate: true })

  onScopeDispose(() => {
    disposed = true
    generation += 1
    clearTimer()
    stopStaleTimer()
    controller?.abort()
    controller = null
  })

  return { esd, error, loading, retry }
}
