import {
  fetchDashboardSnapshot,
  type DashboardSnapshotFetchOptions,
  type DashboardSnapshotResult,
} from './dashboardSnapshots'
import {
  buildProductionProcessWipStationWipForLine,
  formatProductionProcessWipStationTitle,
  productionProcessWipLineMatches,
  productionProcessWipLineIsSelected,
  resolveProductionProcessWipDisplayLineCode,
  resolveProductionProcessWipLineFilter,
  stationSeriesForLine,
  stationWipHasValues,
} from './kbn05ProductionProcessWipStationWip'

type RecordValue = Record<string, unknown>

export interface ProductionProcessWipOperationColumn {
  opCode: string
  opUnifiedName: string
  columnKey?: string
  sortNo: number
  colNum: number | null
}

export interface ProductionProcessWipViewModel {
  sourceUpdatedAt?: string
  snapshotVersion?: string
  lineWIP: {
    title: string
    categories: string[]
    values: Array<number | null>
  }
  lineWIPAnalysis: {
    categories: string[]
    wipValues: number[]
    orderValues: number[]
  }
  operationColumns: ProductionProcessWipOperationColumn[]
  projectInfo: Array<{
    rowKey?: string
    project: string
    partNumber: string
    workOrder: string
    plannedQuantity: number
    line: string
    operationValues: Record<string, number | null>
    wip: number | null
  }>
}

function asRecord(value: unknown): RecordValue {
  return value && typeof value === 'object' ? value as RecordValue : {}
}

function asArray(value: unknown): RecordValue[] {
  return Array.isArray(value)
    ? value.filter((item): item is RecordValue => Boolean(item && typeof item === 'object'))
    : []
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function number(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return null
}

function firstText(record: RecordValue, ...keys: string[]): string {
  for (const key of keys) {
    const value = text(record[key])
    if (value) return value
  }
  return ''
}

function firstNumber(record: RecordValue, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = number(record[key])
    if (value !== null) return value
  }
  return null
}

function unwrapSnapshot(value: unknown): RecordValue {
  const root = asRecord(value)
  const payload = asRecord(root.payload)
  if (Object.keys(payload).length > 0) return payload
  const nested = asRecord(root.data)
  return Object.keys(asRecord(nested.components)).length > 0 ? nested : root
}

function component(root: RecordValue, name: string): RecordValue {
  const value = asRecord(asRecord(root.components)[name])
  return Object.keys(value).length > 0 ? value : root
}

function sourceUpdatedAt(root: RecordValue, value: RecordValue): string | undefined {
  return firstText(value, 'sourceUpdatedAt') || firstText(root, 'sourceUpdatedAt', 'generatedAt') || undefined
}

function operationColumns(root: RecordValue, componentPayload: RecordValue, rows: RecordValue[]): ProductionProcessWipOperationColumn[] {
  const byName = new Map<string, ProductionProcessWipOperationColumn>()
  for (const raw of [...asArray(root.operationColumns), ...asArray(componentPayload.operationColumns)]) {
    const opUnifiedName = firstText(raw, 'opUnifiedName')
    const columnKey = typeof raw.columnKey === 'string' ? raw.columnKey : opUnifiedName
    if (typeof raw.opUnifiedName !== 'string' || byName.has(columnKey)) continue
    byName.set(columnKey, {
      columnKey,
      opCode: firstText(raw, 'opCode'),
      opUnifiedName,
      sortNo: firstNumber(raw, 'sortNo') ?? Number.MAX_SAFE_INTEGER,
      colNum: firstNumber(raw, 'colNum'),
    })
  }
  if (byName.size === 0) {
    for (const row of rows) {
      for (const opUnifiedName of Object.keys(asRecord(row.operationValues))) {
        const name = opUnifiedName.trim()
        if (!byName.has(name)) {
          byName.set(name, {
            opCode: '',
            opUnifiedName: name,
            sortNo: Number.MAX_SAFE_INTEGER,
            colNum: null,
          })
        }
      }
    }
  }
  return [...byName.values()].sort((left, right) =>
    left.sortNo - right.sortNo
    || (left.colNum ?? Number.MAX_SAFE_INTEGER) - (right.colNum ?? Number.MAX_SAFE_INTEGER)
    || left.opUnifiedName.localeCompare(right.opUnifiedName),
  )
}

function mapDetailRow(
  row: RecordValue,
  columns: ProductionProcessWipOperationColumn[],
): ProductionProcessWipViewModel['projectInfo'][number] {
  const rawValues = asRecord(row.operationValues)
  const values: Record<string, number | null> = {}
  for (const column of columns) {
    const key = column.columnKey ?? column.opUnifiedName
    values[key] = number(rawValues[key])
  }
  return {
    rowKey: firstText(row, 'rowKey'),
    project: firstText(row, 'projectName'),
    partNumber: firstText(row, 'productCode'),
    workOrder: firstText(row, 'moCode'),
    plannedQuantity: firstNumber(row, 'moPlanQty') ?? 0,
    line: firstText(row, 'lineCode'),
    operationValues: values,
    wip: firstNumber(row, 'wipSum'),
  }
}

export async function fetchProductionProcessWipSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<ProductionProcessWipViewModel>> {
  const routeId = text(query.routeId)
  if (!routeId) {
    return {
      status: 400,
      data: null,
      error: { code: 'ROUTE_ID_REQUIRED', message: '缺少 routeId', status: 400 },
    }
  }
  const raw = await fetchDashboardSnapshot<RecordValue>('PRODUCTION_PROCESS_WIP', routeId, options)
  if (!raw.data) return { ...raw, data: null }

  const root = unwrapSnapshot(raw.data)
  const componentPayload = component(root, 'productionProcessWip')
  const header = asRecord(componentPayload.header)
  const factory = asRecord(header.factory)
  const lineStationWip = asRecord(componentPayload.lineStationWip)
  const defaultSelection = asRecord(lineStationWip.defaultSelection)
  const lineWipAnalysis = asRecord(componentPayload.lineWipAnalysis)
  const detailTable = asRecord(componentPayload.detailTable)
  const stationSeries = asArray(lineStationWip.series)
  const analysisSeries = asArray(lineWipAnalysis.series)
  const rows = asArray(detailTable.rows)
  const selectedLine = resolveProductionProcessWipLineFilter(query)
  const filteredRows = rows.filter((row) => productionProcessWipLineIsSelected(firstText(row, 'lineCode'), selectedLine))
  const columns = operationColumns(root, componentPayload, rows)
  const columnOrder = columns.map((column) => column.columnKey ?? column.opUnifiedName)
  const labelsByKey = new Map(columns.map((column) => [column.columnKey ?? column.opUnifiedName, column.opUnifiedName]))
  const defaultLineCode = firstText(defaultSelection, 'lineCode') || firstText(rows[0] || {}, 'lineCode')
  const displayLineCode = resolveProductionProcessWipDisplayLineCode(selectedLine, defaultLineCode, rows)
  const rowsForStation = filteredRows.filter((row) =>
    productionProcessWipLineMatches(firstText(row, 'lineCode'), displayLineCode),
  )
  const displayMoCode = firstText(
    rowsForStation.find((row) => (firstNumber(row, 'wipSum') ?? 0) > 0) || rowsForStation[0] || {},
    'moCode',
  ) || (productionProcessWipLineMatches(displayLineCode, defaultLineCode) ? firstText(defaultSelection, 'moCode') : '')
  let stationWip = buildProductionProcessWipStationWipForLine(rowsForStation, displayLineCode, columnOrder)
  if (!stationWipHasValues(stationWip)) {
    const fallbackSeries = stationSeriesForLine(stationSeries, displayLineCode, defaultLineCode)
    if (fallbackSeries.length > 0) {
      stationWip = {
        categories: fallbackSeries.map((item) => firstText(item, 'opUnifiedName')),
        values: fallbackSeries.map((item) => firstNumber(item, 'wip')),
      }
    }
  }
  const filteredAnalysisSeries = analysisSeries.filter((item) =>
    productionProcessWipLineIsSelected(firstText(item, 'sscode'), selectedLine),
  )
  return {
    ...raw,
    data: {
      sourceUpdatedAt: sourceUpdatedAt(root, componentPayload),
      snapshotVersion: firstText(root, 'snapshotVersion'),
      lineWIP: {
        title: formatProductionProcessWipStationTitle(
          firstText(lineStationWip, 'titleTemplate'),
          firstText(factory, 'displayName'),
          displayLineCode,
          displayMoCode,
        ),
        categories: stationWip.categories.map((key) => labelsByKey.get(key) ?? key),
        values: stationWip.values,
      },
      lineWIPAnalysis: {
        categories: filteredAnalysisSeries.map((item) => firstText(item, 'sscode')),
        wipValues: filteredAnalysisSeries.map((item) => firstNumber(item, 'wip') ?? 0),
        orderValues: filteredAnalysisSeries.map((item) => firstNumber(item, 'workOrderCount') ?? 0),
      },
      operationColumns: columns,
      projectInfo: filteredRows.map((row) => mapDetailRow(row, columns)),
    },
  }
}
