/**
 * KBN-13「工单WIP明细」按需下钻。
 *
 * 对应 C# `HMIWorkOrder/ViewBoard` 组装页：点击「工单WIP」数字打开
 * `HMIWorkOrder/WIPDetail` → `HMIWorkOrderDal.GetWorkOrderWipData`。
 * 后端接口每次只查一个 MOCODE，不进周期性快照。
 */

import axios from 'axios'
import { getCachedDashboardRoutes } from './dashboardFilters'
import { resolveLoadedDashboardRouteId } from './dashboardRouteResolve'
import { resolveDashboardRouteId } from './dashboardSnapshots'
import { encodeRouteId } from './routeIdPath'
import { httpClient } from './http'

const DASHBOARD_CODE = 'HMI_WORK_ORDER_WIP'
const PORTAL_CODE = 'assembly_work_order'

export type HmiWorkOrderWipDetailRow = {
  moCode: string
  rcard: string
  opcode: string
  actionResult: string
  sscode: string
  resCode: string
  mdate?: number | null
  mtime?: number | null
}

export type HmiWorkOrderWipDetail = {
  moCode: string
  cosmetic2Opcode?: string
  rows: HmiWorkOrderWipDetailRow[]
}

/**
 * 与快照请求同一条路由解析链（先查已加载目录，再走接口），保证弹窗命中表格数据所属路由。
 */
export async function resolveHmiWorkOrderWipDetailRouteId(
  query: Record<string, unknown> = {},
): Promise<string> {
  const cachedRoutes = getCachedDashboardRoutes(PORTAL_CODE)
  if (cachedRoutes.length > 0) {
    return resolveLoadedDashboardRouteId(DASHBOARD_CODE, cachedRoutes, query)
  }
  return resolveDashboardRouteId(DASHBOARD_CODE, query)
}

export async function fetchHmiWorkOrderWipDetail(
  routeId: string,
  moCode: string,
): Promise<HmiWorkOrderWipDetail> {
  const normalizedRouteId = routeId.trim()
  const normalizedMoCode = moCode.trim()
  if (!normalizedRouteId || !normalizedMoCode) {
    throw new Error('缺少路由或工单号，无法加载工单WIP明细')
  }
  const url =
    `/v1/dashboards/${DASHBOARD_CODE}/routes/${encodeRouteId(normalizedRouteId)}` +
    `/work-orders/${encodeURIComponent(normalizedMoCode)}/wip-detail`
  try {
    const response = await httpClient.get<HmiWorkOrderWipDetail>(url)
    return normalizeDetail(response.data)
  } catch (error) {
    throw new Error(wipDetailErrorMessage(error))
  }
}

function normalizeDetail(value: unknown): HmiWorkOrderWipDetail {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const rows = Array.isArray(source.rows) ? source.rows : []
  return {
    moCode: text(source.moCode),
    cosmetic2Opcode: text(source.cosmetic2Opcode),
    rows: rows
      .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
      .map((row) => ({
        moCode: text(row.moCode),
        rcard: text(row.rcard),
        opcode: text(row.opcode),
        actionResult: text(row.actionResult),
        sscode: text(row.sscode),
        resCode: text(row.resCode),
        mdate: numberOrNull(row.mdate),
        mtime: numberOrNull(row.mtime),
      })),
  }
}

function wipDetailErrorMessage(error: unknown): string {
  const status = axios.isAxiosError(error) ? error.response?.status : undefined
  switch (status) {
    case 401:
      return '登录状态已失效，请重新登录后再试'
    case 404:
      return '该工单不在当前路由范围内或已不存在'
    case 422:
    case 501:
      return '当前制程段不提供工单WIP明细'
    case 503:
      return '工单WIP明细暂不可用，请稍后重试'
    default:
      return '工单WIP明细加载失败，请稍后重试'
  }
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
