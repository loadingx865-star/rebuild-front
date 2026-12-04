import type { LocationQuery } from 'vue-router'
import { formatSmtLocalDate, resolveSmtA6Variant } from '@/config/smtProduction'
import { resolveDashboardContext } from '../config/smtLayoutProfiles.ts'
import type { SmtDashboardRouteContext, SmtProductionQuery } from '../types/smtProduction.ts'

export const SMT_ROUTE_QUERY_FIELDS = [
  'customer',
  'base',
  'department',
  'majorLine',
  'workshop',
  'processSection',
  'line',
  'routeId',
  'model',
  'mode',
  'date',
  'attendance',
  'attendanceStandard',
  'dailyTarget',
  'hourlyStandardOutput',
  'a6Variant',
  'showDeploymentPoint',
  'showEsd',
  'showEnvironment',
  'showTop3',
  'repairStyle',
] as const

function normalizeSource(source: LocationQuery | Record<string, string> | undefined): Record<string, string> {
  if (!source) return {}
  return Object.entries(source).reduce<Record<string, string>>((result, [key, rawValue]) => {
    const value = Array.isArray(rawValue) ? rawValue[0] : rawValue
    if (value != null && String(value).trim() !== '') result[key] = String(value).trim()
    return result
  }, {})
}

function optionalNumber(value: string | undefined): number | undefined {
  if (value == null || value === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function optionalBoolean(value: string | undefined): boolean | undefined {
  if (value == null || value === '') return undefined
  if (['true', '1', 'show', '显示'].includes(value.toLowerCase())) return true
  if (['false', '0', 'hide', '隐藏', '不显示'].includes(value.toLowerCase())) return false
  return undefined
}

export function resolveSmtDashboardRouteContext(options: {
  routeQuery: LocationQuery | Record<string, string>
  previewQuery?: Record<string, string>
  defaultProcessSection: string
  defaultLine: string
  now?: Date
}): SmtDashboardRouteContext {
  const values = { ...normalizeSource(options.previewQuery), ...normalizeSource(options.routeQuery) }
  const requestedCustomer = values.customer
  const processSection = values.processSection || options.defaultProcessSection
  const line = values.line || options.defaultLine
  const profileContext = requestedCustomer
    ? resolveDashboardContext({ customer: requestedCustomer, processSection, line })
    : resolveDashboardContext({ processSection, line })
      // 通用直达链接没有客户筛选；动态线体复用标准布局，不要求在线体示例表中预置。
      ?? resolveDashboardContext({ customer: 'OV', processSection, line })
  if (!profileContext) throw new Error(`未配置制程段 + 线体组合: ${processSection} / ${line}`)

  return {
    processSection,
    line,
    customer: profileContext.customer,
    a6Variant: resolveSmtA6Variant(values.a6Variant),
    ...(optionalBoolean(values.showDeploymentPoint) !== undefined
      ? { showDeploymentPoint: optionalBoolean(values.showDeploymentPoint) }
      : {}),
    ...(optionalBoolean(values.showEsd) !== undefined ? { showEsd: optionalBoolean(values.showEsd) } : {}),
    ...(optionalBoolean(values.showEnvironment) !== undefined
      ? { showEnvironment: optionalBoolean(values.showEnvironment) }
      : {}),
    ...(optionalBoolean(values.showTop3) !== undefined ? { showTop3: optionalBoolean(values.showTop3) } : {}),
    // #13：维修专属样式勾选（前端专用，不影响快照数据范围）。
    ...(optionalBoolean(values.repairStyle) !== undefined
      ? { repairStyle: optionalBoolean(values.repairStyle) }
      : {}),
    mode: values.mode || '正常',
    date: values.date || formatSmtLocalDate(options.now ?? new Date()),
    ...(values.base ? { base: values.base } : {}),
    ...(values.department ? { department: values.department } : {}),
    ...(values.majorLine ? { majorLine: values.majorLine } : {}),
    ...(values.workshop ? { workshop: values.workshop } : {}),
    ...(values.model ? { model: values.model } : {}),
    ...(values.routeId ? { routeId: values.routeId } : {}),
    attendance: optionalNumber(values.attendance),
    attendanceStandard: optionalNumber(values.attendanceStandard),
    dailyTarget: optionalNumber(values.dailyTarget),
    hourlyStandardOutput: optionalNumber(values.hourlyStandardOutput),
  }
}

export function toSmtProductionQuery(context: SmtDashboardRouteContext): SmtProductionQuery {
  const {
    customer,
    processSection,
    line,
    a6Variant,
    showDeploymentPoint,
    showEsd,
    showEnvironment,
    showTop3,
    repairStyle,
    mode,
    date,
    base,
    department,
    majorLine,
    workshop,
    model,
    routeId,
    attendance,
    attendanceStandard,
    dailyTarget,
    hourlyStandardOutput,
  } = context
  return {
    customer,
    processSection,
    line,
    a6Variant,
    showDeploymentPoint,
    showEsd,
    showEnvironment,
    showTop3,
    repairStyle,
    mode,
    date,
    base,
    department,
    majorLine,
    workshop,
    model,
    routeId,
    // Portal preview/manual overrides are part of the route context and must survive into the
    // normalized query: applySmtPortalDisplayOverrides() consumes them for both the real
    // snapshot and the warming placeholder.
    ...(attendance !== undefined ? { attendance } : {}),
    ...(attendanceStandard !== undefined ? { attendanceStandard } : {}),
    ...(dailyTarget !== undefined ? { dailyTarget } : {}),
    ...(hourlyStandardOutput !== undefined ? { hourlyStandardOutput } : {}),
  }
}
export function createSmtProductionQueryKey(query: SmtProductionQuery): string {
  return [
    query.lineBoardVariant ?? 'GENERAL',
    query.customer,
    query.processSection,
    query.line,
    query.routeId ?? '',
    query.a6Variant ?? '',
    query.showDeploymentPoint === undefined ? '' : String(query.showDeploymentPoint),
    query.showEsd === undefined ? '' : String(query.showEsd),
    query.showEnvironment === undefined ? '' : String(query.showEnvironment),
    query.showTop3 === undefined ? '' : String(query.showTop3),
    query.repairStyle === undefined ? '' : String(query.repairStyle),
    query.mode,
    query.date,
    query.base ?? '',
    query.department ?? '',
    query.majorLine ?? '',
    query.workshop ?? '',
    query.model ?? '',
    query.attendance ?? '',
    query.attendanceStandard ?? '',
    query.dailyTarget ?? '',
    query.hourlyStandardOutput ?? '',
  ].join('\u0000')
}
