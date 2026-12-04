/**
 * Catalog-loaded routeId 解析。纯函数，不访问网络。
 * resolveDashboardRouteId 在拉取 routes 后委托到这里。
 */

import {
  matchSmtMaterialDeductionRouteId,
  resolveSmtMaterialDeductionRouteId,
} from './kbn04PortalFilters.ts'
import { matchPasteHeadRoute } from './kbn10UsageMapping.ts'
import { resolveFeederRouteId } from './kbn11FeederPortal.ts'
import { resolveCentralControlRouteId, resolveCentralControlCustomerMode } from './kbn03CentralControlPortalFilters.ts'
import { resolveWorkOrderRouteId } from './kbn02WorkOrderPortalFilters.ts'
import { resolveEquipmentMaintenanceRouteId } from './kbn09EquipmentMaintenancePortal.ts'
import { resolveProductionProcessWipRouteId } from './kbn05ProductionProcessWipPortal.ts'
import { resolveStencilStatusRouteId } from './kbn12StencilPortal.ts'
import { resolveZeroDefectRouteId } from './kbn06ZeroDefectPortalFilters.ts'
import { resolveSmtRepairWorkOrderRouteId } from './kbn17SmtRepairWorkOrderPortal.ts'
import { resolvePersonnelQualificationRouteId } from './kbn07StaffQualificationPortal.ts'
import { resolveKeyPersonnelAttendanceRouteId } from './kbn08KeyPersonnelAttendancePortal.ts'
import { resolveMainboardRepairRouteId } from './kbn16MainboardRepairPortal.ts'
import { resolveHmiWorkOrderRouteId } from './kbn13HmiWorkOrderPortal.ts'

export type LoadedDashboardRoute = {
  routeId: string
  [key: string]: unknown
}

function normalizeSelector(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

const ROUTE_SELECTOR_ALIASES: Record<string, string> = {
  惠州: 'hz',
  南昌: 'nc',
  '惠州 smt': 'lct_messmt',
  惠州smt: 'lct_messmt',
  '惠州3号楼smt': 'lct_mes3hsmt',
  汽车电子: 'lct_mesae',
  '南昌smt': 'lct_mesncsmt',
  '惠州-制造三部': 'lct_mesprod',
  '惠州-制造一部': 'lct_mes01',
  '惠州-制造五部': 'lct_mes05',
  '惠州制造三部': 'lct_mesprod',
  '惠州制造一部': 'lct_mes01',
  '惠州制造五部': 'lct_mes05',
  '南昌荣耀': 'lct_mesncshr',
  '南昌组包': 'lct_mesnc',
  '南昌基地制造二部': 'lct_mesnchw',
  '南昌-组包库': 'lct_mesnc',
  '南昌基地制造五部': 'lct_mesncshr',
  // 展示名统一后，客户《筛选项统一.xlsx》口径继续可解析（新链接）。
  '惠州-制造-制造一部【二期4楼】': 'lct_mes01',
  '惠州-制造-制造一部【二期2&3楼】': 'lct_mesprod',
  '惠州-制造-制造一部【三期】': 'oracle-hz-pu3l-meszb',
  '惠州-制造-制造三部【二期】': 'lct_messmt',
  '惠州-制造-制造三部【三期】': 'lct_mes3hsmt',
  '惠州-制造-制造五部': 'lct_mes05',
  '惠州-制造-汽车电子【三期】': 'oracle-hz-mesae',
  '南昌-制造-制造一部': 'lct_mesncsmt',
  '南昌-制造-制造二部': 'lct_mesnchw',
  '南昌-制造-制造三部': 'oracle-nc-xm-mesncmistb',
  '南昌-制造-制造五部': 'lct_mesncshr',
  '南昌-制造-制造六部': 'oracle-nc-ssx-mesnc',
}

function routeSelectorMatches(value: string, route: LoadedDashboardRoute, keys: readonly string[]): boolean {
  const aliases = [value, ROUTE_SELECTOR_ALIASES[value]].filter(Boolean)
  const routeValues = keys.map((key) => normalizeSelector(route[key])).filter(Boolean)
  return aliases.some((alias) => routeValues.includes(alias))
}

export function matchDashboardRouteId(
  dashboardCode: string,
  routes: LoadedDashboardRoute[],
  query: Record<string, unknown> = {},
): string | null {
  const code = String(dashboardCode ?? '').trim().toUpperCase()
  if (code === 'SMT_MATERIAL_DEDUCTION') {
    return matchSmtMaterialDeductionRouteId(routes, query)
  }
  return null
}

export function resolveLoadedDashboardRouteId(
  dashboardCode: string,
  routes: LoadedDashboardRoute[],
  query: Record<string, unknown> = {},
): string {
  const code = String(dashboardCode ?? '').trim().toUpperCase()
  if (code === 'SMT_PASTE_HEAD_USAGE' || code === 'SMT_SUCTION_NOZZLE_USAGE') {
    return matchPasteHeadRoute(routes, query)
  }
  if (code === 'SMT_MATERIAL_DEDUCTION') {
    return resolveSmtMaterialDeductionRouteId(routes, query)
  }

  if (code === 'FEEDER_MAINTENANCE_WARNING') {
    const routeId = resolveFeederRouteId(routes, query)
    if (!routeId) {
      throw new Error('ROUTE_NOT_FOUND：未找到匹配筛选条件的 FEEDER_MAINTENANCE_WARNING 路由')
    }
    return routeId
  }

  if (code === 'ZERO_DEFECT') {
    const routeId = resolveZeroDefectRouteId(routes, query)
    if (!routeId) {
      throw new Error('ROUTE_NOT_FOUND：未找到匹配筛选条件的零缺陷看板路由（需选择基地 + 线体）')
    }
    return routeId
  }

  if (code === 'ZERO_DEFECT_STAFF_QUALIFICATION') {
    const routeId = resolvePersonnelQualificationRouteId(routes, query)
    if (!routeId) {
      throw new Error('ROUTE_NOT_FOUND：未找到匹配筛选条件的人员资质看板路由（需选择基地 + 线体）')
    }
    return routeId
  }

  if (code === 'KEY_POSITION_ATTENDANCE') {
    const routeId = resolveKeyPersonnelAttendanceRouteId(routes, query)
    if (!routeId) {
      throw new Error('ROUTE_NOT_FOUND：未找到匹配筛选条件的关键岗位人员看板路由（需选择基地 + 账套）')
    }
    return routeId
  }

  if (code === 'WORK_ORDER_WIP_GENERAL') {
    const routeId = resolveWorkOrderRouteId(routes, query)
    if (!routeId) {
      throw new Error('ROUTE_NOT_FOUND：未找到匹配筛选条件的 WORK_ORDER_WIP_GENERAL 路由（需选择基地 + 制造部）')
    }
    return routeId
  }

  if (code === 'CONTROL_CENTER_GENERAL' || code === 'CONTROL_CENTER_HMI') {
    const customer = resolveCentralControlCustomerMode(
      query.customer === '示例客户' || query.customer === '示例客户定制看板' ? 'packaging_production' : 'central_control',
      query.customer,
    )
    const routeId = resolveCentralControlRouteId(routes, { ...query, customer }, customer === '示例客户' ? 'packaging_production' : 'central_control')
    if (!routeId) {
      throw new Error(`ROUTE_NOT_FOUND：未找到匹配筛选条件的 ${code} 路由`)
    }
    return routeId
  }

  if (code === 'EQUIPMENT_MAINTENANCE') {
    const routeId = resolveEquipmentMaintenanceRouteId(routes, query)
    if (!routeId) {
      throw new Error('ROUTE_NOT_FOUND：未找到匹配筛选条件的 EQUIPMENT_MAINTENANCE 路由（需选择基地 + 制造部）')
    }
    return routeId
  }

  if (code === 'SMT_MAINBOARD_REPAIR') {
    const routeId = resolveMainboardRepairRouteId(routes, query)
    if (!routeId) {
      throw new Error('ROUTE_NOT_FOUND：未找到匹配筛选条件的 SMT_MAINBOARD_REPAIR 路由（需选择基地、制造部、车间和客户类型）')
    }
    return routeId
  }

  if (code === 'SMT_REPAIR_WORK_ORDER') {
    const routeId = resolveSmtRepairWorkOrderRouteId(routes, query)
    if (!routeId) {
      throw new Error('ROUTE_NOT_FOUND：未找到匹配筛选条件的 SMT_REPAIR_WORK_ORDER 路由（需选择基地、制造部与车间）')
    }
    return routeId
  }

  if (code === 'PRODUCTION_PROCESS_WIP') {
    const routeId = resolveProductionProcessWipRouteId(query)
    if (!routeId) {
      throw new Error('ROUTE_NOT_FOUND：未找到匹配筛选条件的 PRODUCTION_PROCESS_WIP 路由（需选择基地 + 制造部）')
    }
    return routeId
  }

  if (code === 'STENCIL_STATUS') {
    return resolveStencilStatusRouteId(routes, query)
  }

  const requestedRouteId = normalizeSelector(query.routeId)
  const requestedDimensions = [
      {
        value: normalizeSelector(query.accountSet),
        keys: ['factoryCode', 'factory', 'bigsscode', 'base', 'accountSet'],
      },
      { value: normalizeSelector(query.line || query.lineCode || query.sscode), keys: ['line', 'lineCode', 'sscode', 'lineName'] },
      { value: normalizeSelector(query.department || query.departmentCode), keys: ['department', 'departmentCode', 'deptCode', 'departmentName'] },
      { value: normalizeSelector(query.workshop || query.workshopName), keys: ['workshop', 'workshopName', 'workshopCode', 'segName', 'segCode'] },
      { value: normalizeSelector(query.factory || query.base), keys: ['factory', 'factoryCode', 'bigsscode', 'base', 'factoryName'] },
    ].filter((dimension) => dimension.value)

  if (requestedRouteId) {
    const route = routes.find((item) => normalizeSelector(item.routeId) === requestedRouteId)
    if (!route) throw new Error('ROUTE_NOT_FOUND：未找到请求的路由' + String(query.routeId))
    return route.routeId
  }

  if (requestedDimensions.length === 0) {
    throw new Error('ROUTE_NOT_FOUND: dashboard requires an explicit filter route')
  }

  const route = routes.find((item) => requestedDimensions.every(({ value, keys }) =>
    keys.map((key) => normalizeSelector(item[key])).filter(Boolean).includes(value)))
  if (!route) throw new Error('ROUTE_NOT_FOUND：未找到匹配筛选条件的 ' + code + ' 路由')
  return route.routeId
}
