/**
 * KBN-12 钢网状态看板（STENCIL_STATUS / stencil_status）Mock 数据。
 *
 * 钢网看板的账套由 route 的 `sourceSystemCode` 映射（`accountSetValuesForRoute`），
 * 真实后端惠州侧全是 `_STANDBY`（表外），故 mock 用表内 `MES_ORACLE_HZ_SMT`。
 * 快照契约：`components.stencilStatus.header` + `details[]`，映射走生产代码
 * `fetchStencilStatusSnapshot` / `stencilStatusLabel` / `stencilStatusDistributionBucket`。
 */

const ORG = {
  factoryCode: 'LCT_MESSMT',
  sourceSystemCode: 'MES_ORACLE_HZ_SMT',
  baseRouteId: 'KBN12_LCT_MESSMT',
  sscode: '24S04',
  workshopName: 'SMT2',
  workshopDesc: 'SMT二车间',
} as const

const MODELS = ['M149 MB', 'M150 MB', 'M151 MB', 'M152 MB']

/** 7 个聚合状态桶的明细分布。 */
const STATUS_SEQUENCE = [
  '使用中', '使用中', '入库', '待检测', '使用中', '出库', '入库', '待清洗',
  '使用中', '使用中', '入库', '待检测', '使用中', '出库', '退回', '入库',
  '使用中', '待清洗', '使用中', '入库', '待检测', '使用中', '出库', '使用中',
  '入库', '退回', '使用中', '待清洗', '使用中', '入库', '待检测', '使用中',
  '出库', '入库', '退回', '使用中', '待清洗', '待检测', '入库', '报废',
]

function hash(value: string): number {
  return [...value].reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) >>> 0, 13)
}

const DETAILS = STATUS_SEQUENCE.map((status, index) => {
  const model = MODELS[index % MODELS.length]
  const seed = hash(`${model}:${index}`)
  return {
    apid: `APID-${String(1000 + index)}`,
    model,
    area: index % 5 === 0 ? '线外' : ORG.sscode,
    workshopCode: ORG.workshopName,
    workshopDesc: ORG.workshopDesc,
    status,
    resumeDate: `2026-09-${String((index % 26) + 1).padStart(2, '0')}`,
    resumeTime: `${String(8 + (index % 10)).padStart(2, '0')}:${String((index * 7) % 60).padStart(2, '0')}:00`,
    usedTimes: 5 + (seed % 28),
    maxUsage: 30,
    version: `V${1 + (index % 3)}`,
    plateTable: `TBL-${1 + (index % 6)}`,
    tensionA: Number((30 + (seed % 8)).toFixed(1)),
    tensionB: Number((30 + ((seed + 3) % 8)).toFixed(1)),
    tensionC: Number((30 + ((seed + 6) % 8)).toFixed(1)),
    tensionD: Number((30 + ((seed + 9) % 8)).toFixed(1)),
    tensionE: Number((30 + ((seed + 2) % 8)).toFixed(1)),
    tensionF: Number((30 + ((seed + 5) % 8)).toFixed(1)),
    maintainer: index % 2 === 0 ? '陆杰锋' : '吴永昌',
  }
})

function mockSourceUpdatedAt(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}+08:00`
}

/** `/v1/dashboards/STENCIL_STATUS/routes` 路由目录。 */
export const STENCIL_STATUS_MOCK_ROUTES = [
  {
    routeId: `${ORG.baseRouteId}~${ORG.sscode}`,
    factoryCode: ORG.factoryCode,
    bigsscode: ORG.factoryCode,
    sourceSystemCode: ORG.sourceSystemCode,
    sscode: ORG.sscode,
    line: ORG.sscode,
    workshopName: ORG.workshopName,
    workshopDesc: ORG.workshopDesc,
    segcode: ORG.workshopName,
  },
]

/** `/factories/{factory}/statuses` 状态发现（返回 7 个聚合桶）。 */
export const STENCIL_STATUS_MOCK_STATUSES = ['待检测', '待清洗', '使用中', '出库', '入库', '退回', '报废']

/** `/factories/{factory}/big-lines` 大线列表。 */
export const STENCIL_STATUS_MOCK_BIG_LINES = [{ paramCode: 'SMT', paramAlias: 'SMT' }]

/** `/factories/{factory}/big-lines/{paramAlias}/workshops` 车间列表。 */
export const STENCIL_STATUS_MOCK_WORKSHOPS = [{ segcode: ORG.workshopName, segdesc: ORG.workshopDesc }]

/** `/.../workshops/{segcode}/lines` 线体列表。 */
export const STENCIL_STATUS_MOCK_WORKSHOP_LINES = [{ sscode: ORG.sscode }]

/** `/factories/{factory}/lines` 线体列表。 */
export const STENCIL_STATUS_MOCK_LINES = [
  { factoryCode: ORG.factoryCode, sscode: ORG.sscode, routeId: `${ORG.baseRouteId}~${ORG.sscode}` },
]

/**
 * 构造 STENCIL_STATUS 快照（header + details）。
 * 状态归一、排序、机型/状态过滤都在生产代码里。
 */
export function buildStencilStatusMockSnapshot(): Record<string, unknown> {
  return {
    sourceUpdatedAt: mockSourceUpdatedAt(),
    components: {
      stencilStatus: {
        header: {
          factoryCode: ORG.factoryCode,
          department: '制造三部',
          floor: '四楼',
          sscode: ORG.sscode,
          line: ORG.sscode,
          longcheerModel: MODELS[0],
          base: '惠州',
          accountSet: '惠州-制造-制造三部【二期】',
          sourceUpdatedAt: mockSourceUpdatedAt(),
        },
        details: DETAILS,
      },
    },
  }
}

export function buildStencilStatusMockDetailsPage(page = 1, pageSize = 10, sortValues: string[] = []): Record<string, unknown> {
  const rows = [...DETAILS]
  const sort = (sortValues.length ? sortValues : ['resumeDate,desc', 'resumeTime,desc']).map((value) => {
    const [field, direction = 'asc'] = value.split(',')
    return { field, direction: direction === 'asc' ? 'asc' : 'desc' }
  })
  if (!sort.some((item) => item.field === 'apid')) sort.push({ field: 'apid', direction: 'asc' })
  for (let index = sort.length - 1; index >= 0; index -= 1) {
    const condition = sort[index]
    rows.sort((left, right) => {
      const a = String(left[condition.field as keyof typeof left] ?? '')
      const b = String(right[condition.field as keyof typeof right] ?? '')
      return a.localeCompare(b, 'zh-CN', { numeric: true }) * (condition.direction === 'asc' ? 1 : -1)
    })
  }
  const safePage = Math.max(1, Math.floor(page))
  const safePageSize = Math.min(500, Math.max(1, Math.floor(pageSize)))
  const total = rows.length
  const totalPages = total === 0 ? 0 : Math.ceil(total / safePageSize)
  const start = (safePage - 1) * safePageSize
  return {
    sourceUpdatedAt: '2026-10-16T10:00:00+08:00',
    sourceUpdatedAtEstimated: false,
    snapshotVersion: 'mock-stencil-v1',
    header: {
      factoryCode: ORG.factoryCode,
      sscode: ORG.sscode,
      longcheerModel: MODELS[0],
      planPresent: true,
      cycleTimeConfigured: true,
    },
    summary: {
      onlineTotal: total,
      statusCounts: DETAILS.reduce<Record<string, number>>((counts, row) => {
        counts[row.status] = (counts[row.status] || 0) + 1
        return counts
      }, {}),
      processCleanAlertCount: 0,
      manualCleanAlertCount: 0,
      returnedAlertCount: 0,
      usageAlertCount: 0,
      needCleanCount: DETAILS.filter((row) => row.status === '待清洗').length,
      scrapCount: DETAILS.filter((row) => row.status === '报废').length,
    },
    details: rows.slice(start, start + safePageSize),
    alerts: [],
    page: safePage,
    pageSize: safePageSize,
    total,
    totalPages,
    hasNext: safePage < totalPages,
    sort,
  }
}
