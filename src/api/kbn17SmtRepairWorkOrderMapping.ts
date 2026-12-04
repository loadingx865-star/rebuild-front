type RecordValue = Record<string, unknown>

export type SmtRepairWorkOrderTrendAxis = {
  countMin: number
  countMax: number
  countInterval: number
  pctMin: number
  pctMax: number
  pctInterval: number
}

export type SmtRepairWorkOrderTrendData = {
  categories: string[]
  orderCount: number[]
  overdueOrderCount: number[]
  completedOrderCount: number[]
  closeRate: number[]
  axis?: SmtRepairWorkOrderTrendAxis
}

export type SmtRepairWorkOrderDetailRow = {
  sn: string
  inboundDate: string
  receiver: string
  receiveTime: string
}

export type SmtRepairWorkOrderSummaryRow = {
  model: string
  orderNo: string
  totalStock: number
  time0_12h: number
  time12_24h: number
  time1_3d: number
  time3_7d: number
  time7dPlus: number
  projectCodeRaw?: string
  customProjectCode?: string
}

export interface SmtRepairWorkOrderViewModel {
  sourceUpdatedAt?: string
  workshopInfo: {
    workshopCode: string
    ts: string
    smtOrderCount: number
  }
  dailyTrend: SmtRepairWorkOrderTrendData
  workOrderSummary: SmtRepairWorkOrderSummaryRow[]
  snByMo: Record<string, SmtRepairWorkOrderDetailRow[]>
  projectOptions: string[]
}

function asRecord(value: unknown): RecordValue | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : null
}

function asArray(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.filter((item) => asRecord(item)) as RecordValue[] : []
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => text(item)).filter(Boolean) : []
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function number(value: unknown): number {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : 0
}

function toNumberSeries(value: unknown): number[] {
  return Array.isArray(value)
    ? value.map((item) => {
        const numeric = Number(item)
        return Number.isFinite(numeric) ? numeric : 0
      })
    : []
}

function unwrapComponentPayload(rawSnapshot: RecordValue): RecordValue {
  const payload = asRecord(rawSnapshot.payload) ?? {}
  const data = asRecord(rawSnapshot.data) ?? {}
  const base = Object.keys(payload).length > 0
    ? payload
    : Object.keys(data).length > 0
      ? data
      : rawSnapshot
  const components = asRecord(base.components ?? rawSnapshot.components) ?? {}
  const componentPayload = asRecord(components.smtRepairWorkOrder)
  if (componentPayload && Object.keys(componentPayload).length > 0) {
    return componentPayload
  }
  if (Object.keys(components).length > 0) {
    return { ...base, ...components }
  }
  return base
}

function mapSnRows(value: unknown): SmtRepairWorkOrderDetailRow[] {
  return asArray(value).map((row) => ({
    sn: text(row.sn),
    inboundDate: text(row.inDate ?? row.inboundDate),
    receiver: text(row.userName ?? row.receiver),
    receiveTime: text(row.inTime ?? row.receiveTime),
  }))
}

function mapTrendAxis(value: unknown): SmtRepairWorkOrderTrendAxis | undefined {
  const axis = asRecord(value)
  if (!axis) return undefined
  const hasPct = axis.pctMax !== undefined && axis.pctMax !== null
  const hasCount = axis.countMax !== undefined && axis.countMax !== null
  if (!hasPct && !hasCount) return undefined
  const countMin = number(axis.countMin)
  const countMax = number(axis.countMax)
  const countInterval = number(axis.countInterval)
  const pctMin = number(axis.pctMin)
  const pctMax = number(axis.pctMax)
  const pctInterval = number(axis.pctInterval)
  return {
    countMin,
    countMax: hasCount ? countMax : 10,
    countInterval: countInterval > 0 ? countInterval : Math.max(1, Math.round((countMax - countMin) / 5)),
    pctMin,
    pctMax: hasPct ? pctMax : 100,
    pctInterval: pctInterval > 0 ? pctInterval : Math.max(1, Math.round((pctMax - pctMin) / 5)),
  }
}

export function mapSmtRepairWorkOrderSnapshot(rawSnapshot: unknown): SmtRepairWorkOrderViewModel {
  const root = asRecord(rawSnapshot) ?? {}
  const payload = unwrapComponentPayload(root)
  const headerContext = asRecord(payload.headerContext) ?? {}
  const moQty = asRecord(payload.moQty) ?? {}
  const dailyTrend = asRecord(payload.dailyTrend) ?? {}
  const moAge = asRecord(payload.moAge) ?? {}
  const projectOptions = asRecord(payload.projectOptions) ?? {}
  const snByMoRaw = asRecord(payload.snByMo) ?? {}

  const segcode = text(headerContext.segcode ?? payload.segcode)
  const smtOrderCount = number(moQty.smtRepairMoQty)

  const workOrderSummary = asArray(moAge.rows).map((row) => ({
    model: text(row.projectCode) || text(row.projectCodeRaw) || '-',
    orderNo: text(row.moCode) || '-',
    totalStock: number(row.totalWip),
    time0_12h: number(row.wip0T12),
    time12_24h: number(row.wip12T24),
    time1_3d: number(row.wip24T72),
    time3_7d: number(row.wip72T168),
    time7dPlus: number(row.wip168T),
    projectCodeRaw: text(row.projectCodeRaw),
    customProjectCode: text(row.customProjectCode),
  }))

  const snByMo: Record<string, SmtRepairWorkOrderDetailRow[]> = {}
  for (const [moCode, rows] of Object.entries(snByMoRaw)) {
    const key = text(moCode)
    if (!key) continue
    snByMo[key] = mapSnRows(rows)
  }

  return {
    sourceUpdatedAt: text(payload.sourceUpdatedAt ?? root.sourceUpdatedAt) || undefined,
    workshopInfo: {
      workshopCode: segcode || '-',
      ts: segcode || '-',
      smtOrderCount,
    },
    dailyTrend: {
      categories: asStringArray(dailyTrend.labels ?? dailyTrend.categories),
      orderCount: toNumberSeries(dailyTrend.moQty ?? dailyTrend.orderCount),
      overdueOrderCount: toNumberSeries(dailyTrend.overTimeMoQty ?? dailyTrend.overdueOrderCount),
      completedOrderCount: toNumberSeries(dailyTrend.repairCloseMoQty ?? dailyTrend.completedOrderCount),
      closeRate: toNumberSeries(dailyTrend.closeRatePct ?? dailyTrend.closeRate),
      axis: mapTrendAxis(dailyTrend.axis),
    },
    workOrderSummary,
    snByMo,
    projectOptions: uniqueStrings([
      ...asStringArray(projectOptions.options),
      ...workOrderSummary.map((row) => row.projectCodeRaw).filter((value) => value && value !== 'ALL'),
    ]),
  }
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

/** Filter panel multi-select values are persisted as a comma-separated string. */
export function splitSmtRepairFilterSelection(value: unknown): string[] {
  return uniqueStrings(
    text(value)
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item && item !== '全部' && item !== 'ALL'),
  )
}

export function filterSmtRepairWorkOrderSummary(
  rows: SmtRepairWorkOrderSummaryRow[],
  filters: { project?: string; customer?: string; workOrder?: string },
): SmtRepairWorkOrderSummaryRow[] {
  const projects = splitSmtRepairFilterSelection(filters.project)
  const customers = splitSmtRepairFilterSelection(filters.customer)
  const workOrders = splitSmtRepairFilterSelection(filters.workOrder)
  const hasFilter = projects.length > 0 || customers.length > 0 || workOrders.length > 0

  const detailRows = rows.filter((row) => row.model !== 'ALL' && row.orderNo !== 'ALL')
  const filtered = detailRows.filter((row) => {
    if (projects.length > 0 && !projects.some((project) =>
      row.projectCodeRaw === project || row.model === project || row.model.startsWith(project))) {
      return false
    }
    if (customers.length > 0 && !customers.includes(row.customProjectCode || '')) return false
    if (workOrders.length > 0 && !workOrders.includes(row.orderNo)) return false
    return true
  })

  if (!hasFilter) {
    return rows
  }

  const selectedRows = filtered
  const allRow = rows.find((row) => row.model === 'ALL' || row.orderNo === 'ALL')
  const aggregate = selectedRows.reduce<SmtRepairWorkOrderSummaryRow>(
    (summary, row) => ({
      ...summary,
      totalStock: summary.totalStock + row.totalStock,
      time0_12h: summary.time0_12h + row.time0_12h,
      time12_24h: summary.time12_24h + row.time12_24h,
      time1_3d: summary.time1_3d + row.time1_3d,
      time3_7d: summary.time3_7d + row.time3_7d,
      time7dPlus: summary.time7dPlus + row.time7dPlus,
    }),
    {
      model: 'ALL',
      orderNo: allRow?.orderNo || '-',
      totalStock: 0,
      time0_12h: 0,
      time12_24h: 0,
      time1_3d: 0,
      time3_7d: 0,
      time7dPlus: 0,
    },
  )

  return [aggregate, ...selectedRows]
}

export function resolveSmtRepairWorkOrderSnRows(
  snByMo: Record<string, SmtRepairWorkOrderDetailRow[]>,
  workOrder?: string,
  fallbackOrderNo?: string,
): SmtRepairWorkOrderDetailRow[] {
  const selectedOrders = splitSmtRepairFilterSelection(workOrder)
  const fallbackOrders = splitSmtRepairFilterSelection(fallbackOrderNo)
  const orders = selectedOrders.length > 0 ? selectedOrders : fallbackOrders
  if (orders.length > 0) {
    return orders.flatMap((order) => snByMo[order] ?? [])
  }
  return []
}
