import axios from 'axios'
import { httpClient } from './http'
import { encodeRouteId } from './routeIdPath'

export type WorkOrderWipOperation = {
  moCode: string
  opcode: string
  opDescription: string
  opSeq: number | null
  wipQty: number
  passQty: number
}

export type WorkOrderWipReport = {
  moCode: string
  rcard: string
  opcode: string
  status: string
  sscode: string
  resCode: string
  testTime: string
}

export type WorkOrderWipOperations = {
  routeId: string
  moCode: string
  rows: WorkOrderWipOperation[]
}

export type WorkOrderWipReports = {
  routeId: string
  moCode: string
  opcode: string
  rows: WorkOrderWipReport[]
}

const INVALID_RESPONSE = 'WIP明细响应与当前工单或工序不匹配，请重新查询'

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(INVALID_RESPONSE)
  return value as Record<string, unknown>
}

function text(value: unknown): string {
  if (value == null) return ''
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error(INVALID_RESPONSE)
  return String(value)
}

function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(INVALID_RESPONSE)
  return value
}

function completeRows(payload: Record<string, unknown>): unknown[] {
  if (!Array.isArray(payload.rows) || payload.rows.length > 20_000) throw new Error(INVALID_RESPONSE)
  return payload.rows
}

function workOrderPath(routeId: string, moCode: string): string {
  if (!routeId.trim() || !moCode.trim()) throw new Error('缺少路由或工单号，无法加载WIP明细')
  return `/v1/dashboards/WORK_ORDER_WIP_GENERAL/routes/${encodeRouteId(routeId)}`
    + `/work-orders/${encodeURIComponent(moCode.trim())}`
}

async function readDetail(url: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const response = await httpClient.get<unknown>(url, { signal, timeout: 35_000 })
  // A warming/error envelope is not a successful empty result. Do not start a polling loop here.
  if (response.status !== 200) throw new Error('WIP明细暂不可用，请稍后重试')
  return record(response.data)
}

/** Complete route operations, in server OPSEQ order; quantities are never recomputed in the client. */
export async function fetchWorkOrderWipOperations(
  routeId: string, moCode: string, signal?: AbortSignal,
): Promise<WorkOrderWipOperations> {
  const payload = await readDetail(`${workOrderPath(routeId, moCode)}/wip-operations`, signal)
  const expectedMoCode = moCode.trim()
  if (payload.routeId !== routeId.trim() || payload.moCode !== expectedMoCode) throw new Error(INVALID_RESPONSE)
  const rows = completeRows(payload).map(value => {
    const row = record(value)
    const opcode = text(row.opcode)
    if (row.moCode !== expectedMoCode) throw new Error(INVALID_RESPONSE)
    return {
      moCode: expectedMoCode, opcode, opDescription: text(row.opDescription),
      opSeq: row.opSeq === null ? null : number(row.opSeq),
      wipQty: number(row.wipQty), passQty: number(row.passQty),
    }
  })
  return { routeId: routeId.trim(), moCode: expectedMoCode, rows }
}

/** All ISCOM=0 reports for the selected source OPCODE; no latest-shift/date/line filter is added. */
export async function fetchWorkOrderWipReports(
  routeId: string, moCode: string, opcode: string, signal?: AbortSignal,
): Promise<WorkOrderWipReports> {
  if (!opcode.trim()) throw new Error('缺少工序代码，无法加载工单详情')
  const payload = await readDetail(
    `${workOrderPath(routeId, moCode)}/operations/${encodeURIComponent(opcode)}/reports`, signal,
  )
  const expectedMoCode = moCode.trim()
  if (payload.routeId !== routeId.trim() || payload.moCode !== expectedMoCode || payload.opcode !== opcode) {
    throw new Error(INVALID_RESPONSE)
  }
  const rows = completeRows(payload).map(value => {
    const row = record(value)
    if (row.moCode !== expectedMoCode || row.opcode !== opcode) throw new Error(INVALID_RESPONSE)
    return {
      moCode: expectedMoCode, opcode, rcard: text(row.rcard), status: text(row.status),
      sscode: text(row.sscode), resCode: text(row.resCode), testTime: text(row.testTime),
    }
  })
  return { routeId: routeId.trim(), moCode: expectedMoCode, opcode, rows }
}

export function workOrderWipPopupError(error: unknown): string {
  if (!axios.isAxiosError(error)) return error instanceof Error ? error.message : 'WIP明细加载失败，请稍后重试'
  switch (error.response?.status) {
    case 401: return '登录状态已失效，请重新登录后再试'
    case 403: return '无权查看当前路由的WIP明细'
    case 404: return '该工单不在当前路由范围内或已不存在'
    case 422: return 'WIP明细超出查询范围，无法完整展示'
    case 429: return 'WIP明细查询繁忙，请稍后重试'
    case 503: return 'WIP明细暂不可用，请稍后重试'
    default: return 'WIP明细加载失败，请稍后重试'
  }
}
