import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { normalizeDashboardQueryValue } from '@/api/dashboardQuery'
import {
  fetchWorkOrderWipOperations, fetchWorkOrderWipReports, workOrderWipPopupError,
  type WorkOrderWipOperation, type WorkOrderWipReport,
} from '@/api/kbn02WorkOrderWipPopups'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'

export type WorkOrderWipPopupContext = Readonly<{
  routeId: string
  moCode: string
  filters: Readonly<Record<string, string>>
}>

export type WorkOrderWipPopupState =
  | { kind: 'closed' }
  | {
    kind: 'operations'; context: WorkOrderWipPopupContext
    loading: boolean; error: string; rows: WorkOrderWipOperation[]
  }
  | {
    kind: 'reports'; context: WorkOrderWipPopupContext; operation: WorkOrderWipOperation
    loading: boolean; error: string; rows: WorkOrderWipReport[]
  }

function snapshotFilters(query: Record<string, unknown>): Readonly<Record<string, string>> {
  return Object.freeze(Object.fromEntries(Object.entries(query)
    .map(([key, value]) => [key, normalizeDashboardQueryValue(value)])))
}

function filterKey(query: Record<string, unknown>): string {
  return JSON.stringify(Object.entries(snapshotFilters(query)).sort(([left], [right]) => left.localeCompare(right)))
}

/**
 * Event contract: work-order WIP -> openOperations(moCode), operation WIP -> openReports(row),
 * second-dialog work order -> reopenOperations(row). The last action always uses the first
 * dialog's captured route/work order/filters, even when that work order is absent from the current page.
 */
export function useWorkOrderWipPopups(query: () => Record<string, unknown>) {
  const state = shallowRef<WorkOrderWipPopupState>({ kind: 'closed' })
  const parentOperations = shallowRef<Extract<WorkOrderWipPopupState, { kind: 'operations' }> | null>(null)
  let requestToken = 0
  let controller: AbortController | undefined
  let disposed = false

  function cancelRequest() {
    requestToken += 1
    controller?.abort()
    controller = undefined
  }

  function close() {
    cancelRequest()
    parentOperations.value = null
    state.value = { kind: 'closed' }
  }

  function closeReports() {
    getAuthCacheNamespace()
    if (state.value.kind !== 'reports') return
    cancelRequest()
    state.value = parentOperations.value ?? { kind: 'closed' }
    parentOperations.value = null
  }

  const stopScopeWatch = watch(() => filterKey(query()), close, { flush: 'sync' })
  const removeSessionListener = onAuthCacheSessionChange(close)

  function startRequest(context: WorkOrderWipPopupContext) {
    cancelRequest()
    const namespace = getAuthCacheNamespace()
    const token = requestToken
    const activeController = new AbortController()
    controller = activeController
    return {
      signal: activeController.signal,
      current: () => !disposed && token === requestToken && !activeController.signal.aborted
        && namespace === getAuthCacheNamespace() && filterKey(context.filters) === filterKey(query()),
    }
  }

  async function loadOperations(context: WorkOrderWipPopupContext) {
    const request = startRequest(context)
    parentOperations.value = null
    state.value = { kind: 'operations', context, loading: true, error: '', rows: [] }
    try {
      const result = await fetchWorkOrderWipOperations(context.routeId, context.moCode, request.signal)
      if (request.current()) state.value = { kind: 'operations', context, loading: false, error: '', rows: result.rows }
    } catch (error) {
      if (request.current()) state.value = { kind: 'operations', context, loading: false, error: workOrderWipPopupError(error), rows: [] }
    }
  }

  async function openOperations(moCode: string): Promise<boolean> {
    if (disposed) return false
    const filters = snapshotFilters(query())
    const routeId = filters.routeId?.trim() ?? ''
    if (!routeId || !moCode.trim()) return false
    const context = Object.freeze({ routeId, moCode: moCode.trim(), filters })
    await loadOperations(context)
    return true
  }

  async function openReports(row: WorkOrderWipOperation): Promise<boolean> {
    getAuthCacheNamespace()
    const parent = state.value
    if (disposed || parent.kind !== 'operations' || parent.loading || row.moCode !== parent.context.moCode
      || !row.opcode.trim() || !parent.rows.includes(row)) return false
    const { context } = parent
    const operation = Object.freeze({ ...row })
    const request = startRequest(context)
    parentOperations.value = parent
    state.value = { kind: 'reports', context, operation, loading: true, error: '', rows: [] }
    try {
      const result = await fetchWorkOrderWipReports(context.routeId, context.moCode, operation.opcode, request.signal)
      if (request.current()) state.value = { kind: 'reports', context, operation, loading: false, error: '', rows: result.rows }
    } catch (error) {
      if (request.current()) state.value = { kind: 'reports', context, operation, loading: false, error: workOrderWipPopupError(error), rows: [] }
    }
    return true
  }

  async function reopenOperations(row: WorkOrderWipReport): Promise<boolean> {
    getAuthCacheNamespace()
    const parent = state.value
    if (disposed || parent.kind !== 'reports' || parent.loading || row.moCode !== parent.context.moCode
      || !parent.rows.includes(row)) return false
    await loadOperations(parent.context)
    return true
  }

  onScopeDispose(() => {
    disposed = true
    close()
    stopScopeWatch()
    removeSessionListener()
  })

  const operations = computed(() => state.value.kind === 'operations' ? state.value
    : state.value.kind === 'reports' ? parentOperations.value : null)
  const reports = computed(() => state.value.kind === 'reports' ? state.value : null)
  return { state: computed(() => state.value), operations, reports, openOperations, openReports, reopenOperations, closeReports, close }
}
