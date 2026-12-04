import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { effectScope, ref } from 'vue'
import { useDashboardSnapshotDisplay } from '../src/composables/useDashboardSnapshotDisplay.ts'
import {
  cascadeWorkOrderFilterOptions,
  resolveWorkOrderRouteId,
  workOrderManufacturerLabel,
  workOrderManufacturerOptions,
} from '../src/api/kbn02WorkOrderPortalFilters.ts'

const workOrderDashboardSource = readFileSync(
  new URL('../src/views/dashboard/WorkOrderQueryDashboard.vue', import.meta.url),
  'utf8',
)
const portalSource = readFileSync(
  new URL('../src/views/Portal.vue', import.meta.url),
  'utf8',
)

/** 从 Portal.vue 切出 `key: [` … 同级 `]` 的字段配置块（文本级切片，够用且不引解析器）。 */
function slicePortalBlock(startMarker: string): string {
  const start = portalSource.indexOf(startMarker)
  assert.notEqual(start, -1, `Portal.vue 里找不到 ${startMarker}`)
  const indent = portalSource.slice(portalSource.lastIndexOf('\n', start) + 1).match(/^\s*/)?.[0].length ?? 0
  const collected: string[] = []
  for (const line of portalSource.slice(start).split('\n')) {
    if (collected.length > 0 && /^\s*\]/.test(line) && (line.match(/^\s*/)?.[0].length ?? 0) <= indent) {
      collected.push(line)
      break
    }
    collected.push(line)
  }
  return collected.join('\n')
}

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

/**
 * ⚠️ 必须带 `sourceSystemCode`：后端 2026-09 起所有看板路由都统一返回它，账套展示名由它派生。
 * 不带的话这些用例走的是「旧后端回落分支」，覆盖不到真实路径。
 * 对应关系取自后端 `/routes` 实测（`bigsscode` ↔ `sourceSystemCode` 1:1）。
 */
const workOrderRoutes = [
  { routeId: 'KBN02_LCT_MESSMT', factoryCode: 'LCT_MESSMT', sourceSystemCode: 'MES_ORACLE_HZ_SMT' },
  { routeId: 'KBN02_LCT_MESNCSMT', factoryCode: 'LCT_MESNCSMT', sourceSystemCode: 'MES_ORACLE_NC_SMT' },
  { routeId: 'KBN02_LCT_MES01', factoryCode: 'LCT_MES01', sourceSystemCode: 'MES_ORACLE_HZ_MD1' },
  { routeId: 'KBN02_LCT_MESProd', factoryCode: 'LCT_MESProd', sourceSystemCode: 'MES_ORACLE_HZ_MD3' },
  { routeId: 'KBN02_LCT_MES05', factoryCode: 'LCT_MES05', sourceSystemCode: 'MES_ORACLE_HZ_MD5' },
  { routeId: 'KBN02_LCT_MESAE', factoryCode: 'LCT_MESAE', sourceSystemCode: 'MES_ORACLE_HZ_MESAE' },
  { routeId: 'KBN02_LCT_MESNCSHR', factoryCode: 'LCT_MESNCSHR', sourceSystemCode: 'MES_ORACLE_NC_RY' },
  // 组包库：客户《筛选项统一.xlsx》表外 → 不下发到筛选下拉（用户 2026-09-23 裁定）。
  { routeId: 'KBN02_LCT_MESNC', factoryCode: 'LCT_MESNC', sourceSystemCode: 'MES_ORACLE_NC_ZB' },
]

test('在制工单基地只展示惠州和南昌，不把账套码当作基地', () => {
  const options = cascadeWorkOrderFilterOptions(workOrderRoutes, {})
  assert.deepEqual([...options.base ?? []].sort(), ['南昌', '惠州'])
  assert.ok(!(options.base ?? []).includes('LCT_MESSMT'))
  assert.deepEqual(options.department, [])
})

test('未选基地时不展示任何账套', () => {
  const options = cascadeWorkOrderFilterOptions(workOrderRoutes, {})
  assert.deepEqual(options.department, [])
})

test('选择惠州后制造部展示完整账套列表', () => {
  const options = cascadeWorkOrderFilterOptions(workOrderRoutes, { base: '惠州' })
  assert.deepEqual(
    [...(options.department ?? [])].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    // 客户《筛选项统一.xlsx》「前端统称」，由 sourceSystemCode 派生。
    [
      '惠州-制造-制造一部【二期4楼】',
      '惠州-制造-制造一部【二期2&3楼】',
      '惠州-制造-制造三部【二期】',
      '惠州-制造-制造五部',
      '惠州-制造-汽车电子【三期】',
    ].sort((a, b) => a.localeCompare(b, 'zh-CN')),
  )
})

test('选择南昌后制造部展示完整账套列表', () => {
  const options = cascadeWorkOrderFilterOptions(workOrderRoutes, { base: '南昌' })
  assert.deepEqual(
    [...(options.department ?? [])].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    // 组包库（MES_ORACLE_NC_ZB）在客户表外，按裁定不下发 → 南昌只剩这两个制造部。
    ['南昌-制造-制造一部', '南昌-制造-制造五部'].sort((a, b) => a.localeCompare(b, 'zh-CN')),
  )
})

test('基地+制造部可解析唯一 routeId', () => {
  const routeId = resolveWorkOrderRouteId(workOrderRoutes, {
    base: '惠州',
    department: '惠州SMT',
  })
  assert.equal(routeId, 'KBN02_LCT_MESSMT')
})

test('选择惠州后制造部不包含南昌账套', () => {
  const options = cascadeWorkOrderFilterOptions(workOrderRoutes, { base: '惠州' })
  for (const label of options.department ?? []) {
    assert.ok(!label.includes('南昌'), `惠州基地不应展示南昌制造部：${label}`)
  }
})

test('snake_case 路由字段仍可映射', () => {
  const options = cascadeWorkOrderFilterOptions([
    { route_id: 'KBN02_LCT_MES01', factory_code: 'LCT_MES01', source_system_code: 'MES_ORACLE_HZ_MD1' },
  ], { base: '惠州' })
  assert.deepEqual(options.department, ['惠州-制造-制造一部【二期4楼】'])
})

test('无 sourceSystemCode 的旧后端回落为既有展示名，不退化成裸代号', () => {
  const options = cascadeWorkOrderFilterOptions([
    { routeId: 'KBN02_LCT_MES01', factoryCode: 'LCT_MES01' },
  ], { base: '惠州' })
  assert.deepEqual(options.department, ['惠州-制造-制造一部【二期4楼】'])
  assert.ok(!(options.department ?? []).includes('LCT_MES01'))
})

test('空结果与后台刷新均保留看板框架', () => {
  assert.match(
    workOrderDashboardSource,
    /<template v-if="!apiMode \|\| apiDisplay\.showMainContent\.value">/,
  )
  const scope = effectScope()
  const refreshing = ref(true)
  const display = scope.run(() => useDashboardSnapshotDisplay({
    loading: ref(false), data: ref({ rows: [] }), error: ref(null),
    warmingRetryCount: ref(0), lastHttpStatus: ref(200), refreshing,
    refresh: async () => {},
  }, { enabled: true, hasRows: () => false }))!
  try {
    assert.equal(display.showMainContent.value, true)
    refreshing.value = false
    assert.equal(display.phase.value, 'empty')
    assert.equal(display.showMainContent.value, true)
  } finally {
    scope.stop()
  }
})

/**
 * 2026-09-28 用户新要求：在制工单两块看板（通用 KBN-02 / HMI KBN-13）的第二级筛选
 * **就是「账套」**（字段名由「制造部」改为「账套」），展示名统一走
 * `workOrderManufacturerLabel` → `accountSetLabelFromFactoryCode(factoryCode)` → 客户表 12 统称。
 *
 * 本用例**反转** 2026-09-27 的旧断言（那时用户要求「按后端实际返回的制造部短名，不要账套统称」），
 * 2026-09-28 用户重新裁定按全仓统一口径展示 —— 以后不要再翻回去。
 */
test('账套展示名走全仓统一口径（客户表 12 统称）', () => {
  const routes = [
    { routeId: 'KBN02_LCT_MESSMT', factoryCode: 'LCT_MESSMT' },
    { routeId: 'KBN02_LCT_MES01', factoryCode: 'LCT_MES01' },
    { routeId: 'KBN02_LCT_MESProd', factoryCode: 'LCT_MESProd' },
    { routeId: 'KBN02_LCT_MES05', factoryCode: 'LCT_MES05' },
    { routeId: 'KBN02_LCT_MESAE', factoryCode: 'LCT_MESAE' },
    { routeId: 'KBN02_LCT_MESNCSMT', factoryCode: 'LCT_MESNCSMT' },
    { routeId: 'KBN02_LCT_MESNCSHR', factoryCode: 'LCT_MESNCSHR' },
    { routeId: 'KBN02_LCT_MESNC', factoryCode: 'LCT_MESNC' },
  ]
  assert.deepEqual(workOrderManufacturerOptions(routes, '惠州'), [
    '惠州-制造-汽车电子【三期】',
    '惠州-制造-制造三部【二期】',
    '惠州-制造-制造五部',
    '惠州-制造-制造一部【二期2&3楼】',
    '惠州-制造-制造一部【二期4楼】',
  ].sort((a, b) => a.localeCompare(b, 'zh-CN')))
  assert.deepEqual(workOrderManufacturerOptions(routes, '南昌'), [
    '南昌-制造-制造一部',
    '南昌-制造-制造五部',
    '南昌-制造-制造三部',
  ].sort((a, b) => a.localeCompare(b, 'zh-CN')))
  // 选项必须全部是客户表统称（不许再出现「惠州SMT」这类现场短名）
  for (const label of workOrderManufacturerOptions(routes)) {
    assert.match(label, /^(惠州|南昌)-制造-/, `非统一口径展示名：${label}`)
  }
  // 表外代号（客户表没有）仍回落到旧口径，不退化成裸代号才算合格；此处只要求不抛异常
  assert.equal(typeof workOrderManufacturerLabel({ routeId: 'KBN02_X', factoryCode: 'LCT_UNKNOWN' }), 'string')
  // 路由即便另带 displayName，也以统一口径为准（本看板 routes 实际不下发 displayName）
  assert.equal(
    workOrderManufacturerLabel({ routeId: 'KBN02_LCT_MES05', factoryCode: 'LCT_MES05', displayName: '五部（后端下发）' }),
    '惠州-制造-制造五部',
  )
})

test('账套候选纳入统一口径（LCT_MESNC 是客户表内代号 → 南昌-制造-制造三部）', () => {
  const routes = [{ routeId: 'KBN02_LCT_MESNC', factoryCode: 'LCT_MESNC' }]
  assert.deepEqual(workOrderManufacturerOptions(routes, '南昌'), ['南昌-制造-制造三部'])
})

test('两块在制工单看板的级联链禁止「可用但零候选」（下游都声明 requireParentValue）', () => {
  const generic = slicePortalBlock('  work_order_query: [')
  const hmi = slicePortalBlock('  assembly_work_order: [')
  for (const [name, block] of [['work_order_query', generic], ['assembly_work_order', hmi]] as const) {
    // 逐字段切片判定（不能用一条贪婪/惰性正则跨字段匹配，会把中间字段吃掉）
    const positions = [...block.matchAll(/key:\s*'([^']+)'/g)].map((match) => ({ key: match[1], index: match.index ?? 0 }))
    const keys = positions.map((item) => item.key)
    const blocking = positions
      .filter((item, index) => {
        const end = positions[index + 1]?.index ?? block.length
        return /requireParentValue:\s*true/.test(block.slice(item.index, end))
      })
      .map((item) => item.key)
    // 级联候选全部由上一级算出的字段必须阻塞；自由输入的数字阈值不在此列。
    const cascadeKeys = keys.filter((key) => !['base', 'department', 'minExecutionHours', 'maxExecutionHours'].includes(key))
    assert.deepEqual(
      cascadeKeys.filter((key) => !blocking.includes(key)),
      [],
      `${name} 下这些级联字段缺 requireParentValue`,
    )
  }
})

test('在制工单两块看板纳入「账套可见性收口」（选项已是统称，2026-09-28）', () => {
  const mapBlock = slicePortalBlock('const ACCOUNT_SET_FIELD_KEY_BY_DASHBOARD')
  assert.match(mapBlock, /^\s*work_order_query:\s*'department'/m)
  assert.match(mapBlock, /^\s*assembly_work_order:\s*'department'/m)
})

test('Portal 用本看板路由目录产出制造部候选（workOrderManufacturerOptions）', () => {
  assert.match(portalSource, /isWorkOrderManufacturerDashboard\(code\)/)
  assert.match(portalSource, /merged\.department = manufacturerOptions/)
})

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} KBN-02 portal validation test(s) failed`)
}
