import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import type { SmtDashboardRouteContext, SmtProductionResponse, SmtTop3Row } from '@/types/smtProduction'
import type { DefectDetailRow, DefectRankingType } from '@/types/defectDetails'

export type DefectDetailsContext = {
  /** Route, mode, filters, parent snapshot version and captured shift. */
  scopeKey: string
  detailsAvailable: boolean
  first: SmtTop3Row[]
  final: SmtTop3Row[]
}

export function createDefectDetailsContext(
  response: SmtProductionResponse,
  routeContext: SmtDashboardRouteContext,
  presentationVariant: 'default' | 'demo-hmi' | undefined,
  enabled: boolean,
): DefectDetailsContext | null {
  const data = response.regions.a9
  if (!enabled || data.variant !== 'DUAL_TOP3') return null
  return {
    scopeKey: JSON.stringify([
      routeContext, presentationVariant, response.query, response.requestId,
      response.snapshotVersion, response.snapshotGeneratedAt, response.regions.a2.date, data.shiftCode,
    ]),
    first: data.firstTop3,
    final: data.finalTop3,
    detailsAvailable: data.detailsAvailable === true,
  }
}

function validDetail(value: unknown): value is DefectDetailRow {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return Number.isInteger(row.rankNo) && Number(row.rankNo) > 0
    && ['sn', 'moCode', 'sscode', 'failureDescription', 'status'].every(key => row[key] === null || typeof row[key] === 'string')
}

/** Details belong to the displayed snapshot: no request, cross-version lookup or separate cache. */
export function useDefectDetailsDialog(context: () => DefectDetailsContext | null) {
  const state = shallowRef<{ rankingType: DefectRankingType; rankNo?: number; rows: DefectDetailRow[]; error: string } | null>(null)
  const owner = getAuthCacheNamespace()
  let disposed = false
  let sessionInvalidated = false

  function close() {
    state.value = null
  }

  const stopScopeWatch = watch(() => context()?.scopeKey, close, { flush: 'sync' })
  const removeSessionListener = onAuthCacheSessionChange(() => {
    sessionInvalidated = true
    close()
  })

  function open(rankingType: DefectRankingType, rankNo?: number) {
    if (getAuthCacheNamespace() !== owner || disposed || sessionInvalidated) return
    const current = context()
    if (!current) return
    const group = rankingType === 'FIRST_PASS' ? current.first : current.final
    const ranks = rankNo === undefined ? group : group.filter(rank => rank.rankNo === rankNo)
    const selectedRankExists = rankNo === undefined || (Number.isInteger(rankNo) && rankNo > 0 && ranks.length === 1)
    const available = !selectedRankExists ? false : ranks.length === 0 ? current.detailsAvailable
      : ranks.every(rank => rank.detailsAvailable === true
        && Array.isArray(rank.details) && rank.details.every(validDetail))
    state.value = {
      rankingType,
      rankNo,
      // Keep duplicate SNs and backend rank/status verbatim; count is not a detail-row limit.
      rows: available ? ranks.flatMap(rank => rank.details!.map(row => ({ ...row }))) : [],
      error: available ? '' : '明细尚未就绪，请等待看板刷新后重试',
    }
  }

  function retry() {
    if (state.value) open(state.value.rankingType, state.value.rankNo)
  }

  onScopeDispose(() => {
    disposed = true
    close()
    stopScopeWatch()
    removeSessionListener()
  })

  return { state: computed(() => state.value), open, close, retry }
}
