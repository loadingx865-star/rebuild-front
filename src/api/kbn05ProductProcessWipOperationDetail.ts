/**
 * KBN-05 生产工序WIP「选中工序WIP数值」弹框明细。
 *
 * 对应后端按需接口 `GET /v1/dashboards/PRODUCTION_PROCESS_WIP/routes/{routeId}/wip-details`：
 * 每次点击只查一个「线体 + 工单 + 料号 + 工序」的当日最新班次过站行，不进周期快照。
 */

import { request } from './http'
import { encodeRouteId } from './routeIdPath'

const DASHBOARD_CODE = 'PRODUCTION_PROCESS_WIP'

export interface Kbn05OperationDetailRow {
  rowNumber: number
  rcard: string
  dateTime: string
  lineCode: string
  itemCode: string
  opCode: string
  ssCode: string
  moCode: string
  status: string
  colNum: number | null
  shiftCode: string
  repairMemo: string
  intervalMinutes: number | null
}

export interface Kbn05OperationDetail {
  routeId: string
  lineCode: string
  moCode: string
  productCode: string
  operation: string
  opSeq: number
  colNum: number | null
  opCodes: string[]
  reportDate: string
  shiftCode: string
  page: number
  pageSize: number
  totalRows: number
  totalPages: number
  truncated: boolean
  rows: Kbn05OperationDetailRow[]
}

export interface Kbn05OperationDetailQuery {
  lineCode: string
  moCode: string
  productCode: string
  operation: string
  opSeq?: number | null
  page?: number
  size?: number
  export?: boolean
}

export async function fetchKbn05OperationDetail(
  routeId: string,
  query: Kbn05OperationDetailQuery,
): Promise<Kbn05OperationDetail> {
  const normalizedRouteId = routeId.trim()
  if (!normalizedRouteId) {
    throw new Error('缺少路由，无法加载工序WIP明细')
  }
  if (!query.lineCode.trim() || !query.moCode.trim() || !query.productCode.trim() || !query.operation.trim()) {
    throw new Error('缺少线体、工单、料号或工序，无法加载工序WIP明细')
  }
  const params = new URLSearchParams({
    lineCode: query.lineCode.trim(),
    moCode: query.moCode.trim(),
    productCode: query.productCode.trim(),
    operation: query.operation.trim(),
  })
  if (typeof query.opSeq === 'number' && Number.isFinite(query.opSeq)) {
    params.set('opSeq', String(query.opSeq))
  }
  if (typeof query.page === 'number' && query.page > 0) {
    params.set('page', String(query.page))
  }
  if (typeof query.size === 'number' && query.size > 0) {
    params.set('size', String(query.size))
  }
  if (query.export) {
    params.set('export', 'true')
  }
  const url = `/v1/dashboards/${DASHBOARD_CODE}/routes/${encodeRouteId(normalizedRouteId)}`
    + `/wip-details?${params.toString()}`
  const response = await request<Kbn05OperationDetail>({ url, method: 'GET' })
  if (!response.success || !response.data) {
    throw new Error(operationDetailErrorMessage(response.code, response.message))
  }
  return normalizeDetail(response.data)
}

function normalizeDetail(value: unknown): Kbn05OperationDetail {
  const source = asRecord(value)
  return {
    routeId: text(source.routeId),
    lineCode: text(source.lineCode),
    moCode: text(source.moCode),
    productCode: text(source.productCode),
    operation: text(source.operation),
    opSeq: numberOrZero(source.opSeq),
    colNum: numberOrNull(source.colNum),
    opCodes: Array.isArray(source.opCodes)
      ? source.opCodes.map((item) => text(item)).filter((item) => item.length > 0)
      : [],
    reportDate: text(source.reportDate),
    shiftCode: text(source.shiftCode),
    page: numberOrZero(source.page) || 1,
    pageSize: numberOrZero(source.pageSize),
    totalRows: numberOrZero(source.totalRows),
    totalPages: numberOrZero(source.totalPages) || 1,
    truncated: source.truncated === true,
    rows: Array.isArray(source.rows)
      ? source.rows
        .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
        .map((row) => ({
          rowNumber: numberOrZero(row.rowNumber),
          rcard: text(row.rcard),
          dateTime: text(row.dateTime),
          lineCode: text(row.lineCode),
          itemCode: text(row.itemCode),
          opCode: text(row.opCode),
          ssCode: text(row.ssCode),
          moCode: text(row.moCode),
          status: text(row.status),
          colNum: numberOrNull(row.colNum),
          shiftCode: text(row.shiftCode),
          repairMemo: text(row.repairMemo),
          intervalMinutes: numberOrNull(row.intervalMinutes),
        }))
      : [],
  }
}

function operationDetailErrorMessage(code: number | undefined, message: string): string {
  switch (code) {
    case 401:
      return '登录状态已失效，请重新登录后再试'
    case 404:
      return '该工序已不在当前维护轴中，请刷新看板后重试'
    case 400:
      return message && message !== 'Bad Request' ? message : '工序WIP明细查询参数不合法'
    case 503:
      return '工序WIP明细暂不可用，请稍后重试'
    default:
      return message && message !== 'OK' ? message : '工序WIP明细加载失败，请稍后重试'
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function numberOrZero(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
