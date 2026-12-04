import { defineStore } from 'pinia'
import { onScopeDispose, ref } from 'vue'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import { reuseEqualData } from '@/utils/reuseEqualData'
import {
  createSmtQueryKey,
  fetchSmtProductionData,
  normalizeSmtProductionQuery,
} from '@/api/smtProduction'
import { createSmtContextKey } from '@/config/smtProduction'
import { isSnapshotRetryable, isTransientSnapshotHttpError, type DashboardApiError } from '@/api/dashboardSnapshots'
import type {
  SmtProductionError,
  SmtProductionIncrementEvent,
  SmtProductionQuery,
  SmtProductionResponse,
} from '@/types/smtProduction'

function numericSnapshotVersion(value: number | string): number | null {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function toStoreError(error: unknown): SmtProductionError {
  const message = error instanceof Error ? error.message : '看板数据加载失败'
  const snapshotError = error instanceof Error
    ? (error as Error & { snapshotError?: DashboardApiError }).snapshotError
    : undefined
  if (snapshotError) {
    return {
      code: snapshotError.status === 404 ? 'ROUTE_NOT_FOUND' : 'NETWORK_ERROR',
      message,
      snapshotError,
      retryable: isSnapshotRetryable(snapshotError) || isTransientSnapshotHttpError(snapshotError) || snapshotError.status === 429,
    }
  }
  if (message.includes('ROUTE_NOT_FOUND')) {
    return { code: 'ROUTE_NOT_FOUND', message, retryable: false }
  }
  const invalid = message.includes('未配置') || message.includes('不能为空') || message.includes('日期格式')
  return {
    code: invalid ? 'INVALID_COMBINATION' : 'NETWORK_ERROR',
    message,
    retryable: !invalid,
  }
}

type LoadOptions = {
  force?: boolean
  consumerId?: symbol
  onWarmupAttempt?: (attempt: number, maxAttempts: number) => void
}

export const useSmtProductionStore = defineStore('smtProduction', () => {
  const snapshots = ref<Record<string, SmtProductionResponse>>({})
  const loadingByKey = ref<Record<string, boolean>>({})
  const errorsByKey = ref<Record<string, SmtProductionError | null>>({})
  const requestVersionByKey = ref<Record<string, number>>({})
  const lastSequenceByContext = ref<Record<string, number>>({})
  type Pending = {
    controller: AbortController
    consumers: Map<symbol, LoadOptions['onWarmupAttempt']>
    promise: Promise<SmtProductionResponse | null>
    inspection?: Promise<void>
  }
  const pendingRequests = new Map<string, Pending>()
  let session = getAuthCacheNamespace()

  function resetSession(): void {
    session = getAuthCacheNamespace()
    for (const entry of pendingRequests.values()) entry.controller.abort()
    pendingRequests.clear()
    snapshots.value = {}
    loadingByKey.value = {}
    errorsByKey.value = {}
    requestVersionByKey.value = {}
    lastSequenceByContext.value = {}
  }
  const unsubscribe = onAuthCacheSessionChange(resetSession)
  onScopeDispose(() => { unsubscribe(); resetSession() })

  function getSnapshot(input: Partial<SmtProductionQuery>): SmtProductionResponse | null {
    getAuthCacheNamespace()
    return snapshots.value[createSmtQueryKey(normalizeSmtProductionQuery(input))] ?? null
  }

  function cancelLoad(input: Partial<SmtProductionQuery>, consumerId: symbol): void {
    const key = createSmtQueryKey(normalizeSmtProductionQuery(input))
    const entry = pendingRequests.get(key)
    if (!entry) return
    entry.consumers.delete(consumerId)
    if (entry.consumers.size > 0) return
    pendingRequests.delete(key)
    entry.controller.abort()
    loadingByKey.value[key] = false
  }

  async function load(input: Partial<SmtProductionQuery>, options: LoadOptions = {}): Promise<SmtProductionResponse | null> {
    getAuthCacheNamespace()
    const requestSession = session
    const query = normalizeSmtProductionQuery(input)
    const key = createSmtQueryKey(query)
    const consumer = options.consumerId ?? Symbol('standalone-load')
    const existing = pendingRequests.get(key)
    // A force reload skips settled caches; it must not duplicate or cancel another consumer's live request.
    if (existing && loadingByKey.value[key]) {
      existing.consumers.set(consumer, options.onWarmupAttempt)
      return existing.promise
    }
    // A completed main load can still own inspection work; a new load supersedes it.
    existing?.controller.abort()
    const current = snapshots.value[key]
    if (current?.meta.source === 'mock' || current?.meta.source === 'api-fallback') delete snapshots.value[key]
    const controller = new AbortController()
    const entry: Pending = { controller, consumers: new Map([[consumer, options.onWarmupAttempt]]), promise: Promise.resolve(null) }
    pendingRequests.set(key, entry)
    requestVersionByKey.value[key] = (requestVersionByKey.value[key] ?? 0) + 1
    loadingByKey.value[key] = true
    errorsByKey.value[key] = null
    const isCurrent = () => getAuthCacheNamespace() === requestSession
      && pendingRequests.get(key) === entry && !controller.signal.aborted
    entry.promise = fetchSmtProductionData(query, {
      signal: controller.signal,
      force: options.force,
      onWarmupAttempt: (attempt, maxAttempts) => {
        if (isCurrent()) for (const notify of entry.consumers.values()) notify?.(attempt, maxAttempts)
      },
      onInspectionPending: (inspection) => {
        entry.inspection = inspection.then(async (summary) => {
          // Even an immediately available auxiliary result must follow the main commit.
          const response = await entry.promise
          if (!response || !isCurrent()) return
          const snapshot = snapshots.value[key]
          if (snapshot && summary) snapshots.value[key] = { ...snapshot, inspection: summary }
        }).catch(() => {
          // Inspection returns unavailable states for data failures; cancellation is independent.
        }).finally(() => {
          if (pendingRequests.get(key) === entry) pendingRequests.delete(key)
        })
      },
    }).then((response) => {
      if (!isCurrent()) return null
      const previous = snapshots.value[key]
      const next = previous
        ? { ...response, regions: reuseEqualData(previous.regions, response.regions) }
        : response
      snapshots.value[key] = next
      return next
    }).catch((error: unknown) => {
      if (!isCurrent()) return null
      const storeError = toStoreError(error)
      errorsByKey.value[key] = storeError
      const snapshot = snapshots.value[key]
      if (snapshot) snapshot.meta = {
        ...snapshot.meta, stale: true, degraded: true,
        warnings: [...snapshot.meta.warnings, storeError.message],
      }
      return null
    }).finally(() => {
      if (pendingRequests.get(key) !== entry) return
      loadingByKey.value[key] = false
      // Keep cancellation/consumer ownership until the auxiliary request also settles.
      if (!entry.inspection) pendingRequests.delete(key)
    })
    return entry.promise
  }

  function applyIncrement(event: SmtProductionIncrementEvent): boolean {
    const lastSequence = lastSequenceByContext.value[event.contextKey] ?? 0
    if (event.eventSequence <= lastSequence) return false

    const snapshot = snapshots.value[event.queryKey]
    if (!snapshot) return false
    const snapshotContextKey = createSmtContextKey(
      snapshot.context.customer,
      snapshot.context.processSection,
      snapshot.context.line,
    )
    if (snapshotContextKey !== event.contextKey) return false
    const currentSnapshotVersion = numericSnapshotVersion(snapshot.snapshotVersion)
    if (currentSnapshotVersion !== null && event.snapshotVersion < currentSnapshotVersion) return false

    lastSequenceByContext.value[event.contextKey] = event.eventSequence
    snapshots.value[event.queryKey] = {
      ...snapshot,
      snapshotVersion: event.snapshotVersion,
      serverTime: event.serverTime,
      regions: reuseEqualData(snapshot.regions, { ...snapshot.regions, ...event.regions }),
      meta: {
        ...snapshot.meta,
        source: 'api',
        refreshAt: event.serverTime,
        stale: false,
        degraded: false,
      },
    }
    return true
  }
  return { snapshots, loadingByKey, errorsByKey, requestVersionByKey, lastSequenceByContext, getSnapshot, load, cancelLoad, applyIncrement }
})
