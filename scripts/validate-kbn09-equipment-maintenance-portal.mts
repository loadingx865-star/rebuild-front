import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import postcss from 'postcss'
import {
  applyEquipmentMaintenanceDateType,
  cascadeEquipmentMaintenanceFilterOptions,
  resolveEquipmentMaintenanceRouteId,
} from '../src/api/kbn09EquipmentMaintenancePortal.ts'
import {
  collectEquipmentMaintenanceTreeSscodes,
  distinctEquipmentMaintenanceLineCodes,
  distinctEquipmentMaintenanceProcessSections,
  normalizeEquipmentMaintenanceSscode,
  parseEquipmentMaintenanceWorkshopSelection,
  resolveEquipmentMaintenanceMesScope,
} from '../src/api/kbn09EquipmentMaintenanceMesDiscovery.ts'
import { formatEquipmentMaintenanceWorkshopOption } from '../src/api/kbn09EquipmentMaintenanceMesApi.ts'
import { mapEquipmentMaintenanceLineRows, filterEquipmentMaintenanceTreeByProcessSection, resolveEffectiveProcessSection, summarizeEquipmentMaintenanceLines, parseEquipmentMaintenanceLineValues } from '../src/api/kbn09EquipmentMaintenanceMapping.ts'
import { resolveLoadedDashboardRouteId } from '../src/api/dashboardRouteResolve.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []
const equipmentMaintenanceDashboardSource = readFileSync(
  new URL('../src/views/dashboard/EquipmentMaintenanceDashboard.vue', import.meta.url),
  'utf8',
)

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const equipmentRoutes = [
  {
    routeId: 'kbn09-hz-dept3-day',
    factoryCode: 'HZ',
    bigsscode: '3',
    departmentName: '制造三部',
    segcode: 'NONE',
    paramAlias: 'MAINTENANCE',
    kanbanType: 'DayTV',
  },
  {
    routeId: 'kbn09-hz-dept3-week',
    factoryCode: 'HZ',
    bigsscode: '3',
    departmentName: '制造三部',
    segcode: 'NONE',
    paramAlias: 'MAINTENANCE',
    kanbanType: 'WeekTV',
  },
  {
    routeId: 'kbn09-hz-dept6-day',
    factoryCode: 'HZ',
    bigsscode: '6',
    departmentName: '制造六部/惠州SMT',
    segcode: 'NONE',
    paramAlias: 'MAINTENANCE',
    kanbanType: 'DayTV',
  },
  {
    routeId: 'kbn09-nc-dept41-day',
    factoryCode: 'NC',
    bigsscode: '41',
    departmentName: '南昌-组包',
    segcode: 'NONE',
    paramAlias: 'MAINTENANCE',
    kanbanType: 'DayTV',
  },
  {
    routeId: 'kbn09-nc-dept42-day',
    factoryCode: 'NC',
    bigsscode: '42',
    departmentName: '南昌-SMT',
    segcode: 'NONE',
    paramAlias: 'MAINTENANCE',
    kanbanType: 'DayTV',
  },
]

test('基地只展示惠州和南昌', () => {
  const options = cascadeEquipmentMaintenanceFilterOptions(equipmentRoutes, {})
  assert.deepEqual([...options.base ?? []].sort(), ['南昌', '惠州'])
})

test('选择惠州后直接展示 AMS 部门，不转换为 MES 账套', () => {
  const options = cascadeEquipmentMaintenanceFilterOptions(equipmentRoutes, { base: '惠州' })
  assert.deepEqual(options.department, ['制造三部', '制造六部/惠州SMT'])
})

test('AMS 南昌组包部门不因 MES 账套目录排除而消失', () => {
  const options = cascadeEquipmentMaintenanceFilterOptions(equipmentRoutes, { base: '南昌' })
  assert.deepEqual(options.department, ['南昌-组包', '南昌-SMT'])
  assert.equal(resolveEquipmentMaintenanceRouteId(equipmentRoutes, {
    base: '南昌', department: '南昌-组包',
  }), 'kbn09-nc-dept41-day')
})

test('每次目录变化按 AMS 最新部门显示，未知编号无需 MES 映射', () => {
  const previous = [{ routeId: 'new-dept-day', factoryCode: 'HZ', bigsscode: '912',
    departmentName: '动态部门甲', kanbanType: 'DayTV', sourceSystemCode: 'AMS_ORACLE_HZ' }]
  const latest = [{ ...previous[0], departmentName: '动态部门乙' },
    { routeId: 'another-new-dept-day', factoryCode: 'HZ', bigsscode: '913',
      departmentName: '动态部门丙', kanbanType: 'DayTV', sourceSystemCode: 'AMS_ORACLE_HZ' }]
  assert.deepEqual(cascadeEquipmentMaintenanceFilterOptions(previous, { base: '惠州' }).department,
    ['动态部门甲'])
  assert.deepEqual(cascadeEquipmentMaintenanceFilterOptions(latest, { base: '惠州' }).department,
    ['动态部门乙', '动态部门丙'])
  assert.equal(resolveEquipmentMaintenanceRouteId(latest,
    { base: '惠州', department: '动态部门丙' }), 'another-new-dept-day')
  assert.equal(resolveEquipmentMaintenanceRouteId(latest,
    { base: '惠州', department: '动态部门甲' }), null)
  assert.equal(resolveEquipmentMaintenanceMesScope(
    { base: '惠州', department: '动态部门丙' }, latest)?.departmentId, '913')
})

test('原始 AMS 编号可精确解析，未出现在最新目录中的部门不能解析', () => {
  assert.equal(resolveEquipmentMaintenanceRouteId(equipmentRoutes,
    { base: '惠州', department: '3' }), 'kbn09-hz-dept3-day')
  assert.equal(resolveEquipmentMaintenanceRouteId(equipmentRoutes,
    { base: '南昌', department: '制造三部' }), null)
  assert.equal(resolveEquipmentMaintenanceRouteId(equipmentRoutes,
    { base: '惠州', department: '912' }), null)
})

test('没有 AMS 名称时不造编号部门，源名称是数字时也不替换为静态中文名', () => {
  const unnamed = [{ routeId: 'missing-source-name-day', factoryCode: 'HZ', bigsscode: '1', kanbanType: 'DayTV' }]
  assert.deepEqual(cascadeEquipmentMaintenanceFilterOptions(unnamed, { base: '惠州' }).department, [])
  assert.deepEqual(cascadeEquipmentMaintenanceFilterOptions(
    [{ ...unnamed[0], departmentName: '3', sourceSystemCode: 'AMS_ORACLE_HZ', mesSourceSystemCode: null }],
    { base: '惠州' },
  ).department, ['3'])
})

test('旧账套链接可精确解析，历史名称不会覆盖最新 AMS 部门名称', () => {
  assert.equal(resolveEquipmentMaintenanceRouteId(equipmentRoutes,
    { base: '惠州', department: '惠州-制造-制造一部【二期2&3楼】' }), 'kbn09-hz-dept3-day')
  const renamed = [{ ...equipmentRoutes[0], departmentName: '制造六部/惠州SMT' }, equipmentRoutes[2]]
  assert.equal(resolveEquipmentMaintenanceRouteId(renamed,
    { base: '惠州', department: '制造六部/惠州SMT' }), null)
  const currentNameMatchesOldAlias = [{ ...equipmentRoutes[0], departmentName: '惠州SMT' }, equipmentRoutes[2]]
  assert.equal(resolveEquipmentMaintenanceRouteId(currentNameMatchesOldAlias,
    { base: '惠州', department: '惠州SMT' }), 'kbn09-hz-dept3-day')
  assert.equal(resolveEquipmentMaintenanceMesScope(
    { base: '惠州', department: '惠州SMT' }, currentNameMatchesOldAlias)?.departmentId, '3')
})

test('基地+制造部可解析唯一 routeId', () => {
  const routeId = resolveEquipmentMaintenanceRouteId(equipmentRoutes, {
    base: '惠州',
    department: '制造三部',
  })
  assert.equal(routeId, 'kbn09-hz-dept3-day')
})

test('惠州SMT 别名对齐 C# bigsscode=6（制造六部/惠州SMT）', () => {
  const routeId = resolveEquipmentMaintenanceRouteId(equipmentRoutes, {
    base: '惠州',
    department: '惠州SMT',
  })
  assert.equal(routeId, 'kbn09-hz-dept6-day')
  const scope = resolveEquipmentMaintenanceMesScope(
    { base: '惠州', department: '惠州SMT' },
    equipmentRoutes,
  )
  assert.deepEqual(scope, { factoryCode: 'HZ', departmentId: '6' })
})

test('制程段不参与 routeId 解析', () => {
  const routeId = resolveEquipmentMaintenanceRouteId(equipmentRoutes, {
    base: '惠州',
    department: '制造三部',
    processSection: '上板机',
  })
  assert.equal(routeId, 'kbn09-hz-dept3-day')
})

test('切换点检类型时替换 routeId 后缀', () => {
  assert.equal(
    applyEquipmentMaintenanceDateType('kbn09-hz-dept3-day', 'weekly'),
    'kbn09-hz-dept3-week',
  )
  assert.equal(
    applyEquipmentMaintenanceDateType('kbn09-hz-dept3-day', 'monthlyQuarterlyYearly'),
    'kbn09-hz-dept3-mqy',
  )
})

test('KBN-09 snapshot scope includes filters and period, delegating stale-response fencing to the hook', () => {
  assert.match(
    equipmentMaintenanceDashboardSource,
    /scopeKey:\s*\(\)\s*=>\s*JSON\.stringify\(\[Object\.entries\(portalQuery\.value\).*selectedDateType\.value\]/s,
  )
  assert.doesNotMatch(
    equipmentMaintenanceDashboardSource,
    /watch\(selectedDateType,\s*\(\)\s*=>\s*\{\s*if\s*\(apiMode\)\s*void\s*apiSnapshot\.refresh\(\)/s,
  )
})

test('KBN-09 点检矩阵保留完整设备名并以原生悬浮提示展示完整名称', () => {
  assert.match(
    equipmentMaintenanceDashboardSource,
    /:title="getLaneItem\(lane, position - 1\)\?\.name \|\| undefined"/,
  )
  assert.match(equipmentMaintenanceDashboardSource, /<footer class="maintenance-lane__label" :title="lane\.name">/)
})

test('KBN-09 点检矩阵在 Portal 全屏时将悬浮提示留在全屏元素内', () => {
  assert.match(equipmentMaintenanceDashboardSource, /import \{ onDisplayFullscreenChange \} from '@\/utils\/displayFullscreen'/)
  assert.match(equipmentMaintenanceDashboardSource, /const tooltipTeleportTarget = ref<HTMLElement \| null>\(null\)/)
  assert.match(equipmentMaintenanceDashboardSource, /tooltipTeleportTarget\.value = fullscreenElement instanceof HTMLElement \? fullscreenElement : null/)
  assert.match(equipmentMaintenanceDashboardSource, /removeTooltipFullscreenListener = onDisplayFullscreenChange\(syncTooltipTeleportTarget\)/)
  assert.match(equipmentMaintenanceDashboardSource, /<Teleport :to="tooltipTeleportTarget \?\? 'body'">/)
})

test('KBN-09 点检矩阵每行固定以 12 列为视口基准', () => {
  assert.match(equipmentMaintenanceDashboardSource, /const MAX_VISIBLE_EQUIPMENT_LINES = 12/)
  assert.match(equipmentMaintenanceDashboardSource, /const maintenanceLaneSlots = computed<\(MaintenanceLane \| null\)\[\]>/)
  assert.match(equipmentMaintenanceDashboardSource, /maintenanceLanes\.value\[index\] \?\? null/)
  assert.match(equipmentMaintenanceDashboardSource, /v-for="\(lane, index\) in maintenanceLaneSlots"/)
  assert.match(equipmentMaintenanceDashboardSource, /maintenance-lane-placeholder-\$\{index\}/)
  assert.match(equipmentMaintenanceDashboardSource, /laneCount \/ MAX_VISIBLE_EQUIPMENT_LINES \* \(viewportWidth \+ MAINTENANCE_LANE_GAP_PX\) - MAINTENANCE_LANE_GAP_PX/)
  assert.match(
    equipmentMaintenanceDashboardSource,
    /'--line-count': Math\.max\(maintenanceLanes\.length, MAX_VISIBLE_EQUIPMENT_LINES\)/,
  )
  assert.match(equipmentMaintenanceDashboardSource, /'--matrix-width': maintenanceMatrixWidth/)
  assert.match(equipmentMaintenanceDashboardSource, /width: var\(--matrix-width\)/)
})

function checkMaintenanceCellFallback(source: string) {
  const style = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1]
  assert.ok(style)
  const css = postcss.parse(style)
  for (const [selector, property, mix] of [
    ['.maintenance-cell', 'border', '1px solid color-mix(in srgb, var(--maintenance-grid-line) 86%, transparent)'],
    ['.maintenance-cell.is-empty', 'background', 'color-mix(in srgb, var(--refresh-surface) 94%, var(--refresh-blue))'],
    ['.maintenance-cell.is-empty', 'border-color', 'color-mix(in srgb, var(--maintenance-grid-line) 88%, transparent)'],
  ]) {
    let legacy = ''
    let modern = ''
    css.walkRules(rule => {
      if (rule.selector !== selector) return
      const guarded = rule.parent?.type === 'atrule' && rule.parent.name === 'supports'
      rule.walkDecls(property, decl => {
        if (guarded) {
          assert.equal(rule.parent?.type === 'atrule' && rule.parent.params, '(color: color(display-p3 1 1 1))')
          modern = decl.value
        } else {
          assert.ok(!decl.value.includes('color-mix('), `${selector} ${property} 不能在旧内核计算时失效`)
          legacy = decl.value
        }
      })
    })
    assert.match(legacy, /rgba\(/, `${selector} ${property} 必须有可见回退`)
    const alpha = Number(legacy.match(/,\s*([\d.]+)\)$/)?.[1])
    assert.ok(alpha > 0 && alpha <= 1, '格线/背景不可完全透明')
    assert.equal(modern, mix, '现代浏览器仍恢复原有混色规则')
  }
}

test('KBN-09 APK 空白占位格与设备格保留边框、底色回退，现代混色规则不变', () => {
  checkMaintenanceCellFallback(equipmentMaintenanceDashboardSource)
})

test('KBN-09 APK 格线回退门禁能拒绝删除回退或恢复旧混色写法', () => {
  for (const declaration of [
    'border: 1px solid rgba(var(--refresh-line-rgb, 6, 103, 159), 0.3956);',
    'background: rgba(2, 20, 43, 0.9624);',
    'border-color: rgba(var(--refresh-line-rgb, 6, 103, 159), 0.4048);',
  ]) {
    const unsafe = equipmentMaintenanceDashboardSource.replace(declaration, '')
    assert.notEqual(unsafe, equipmentMaintenanceDashboardSource)
    assert.throws(() => checkMaintenanceCellFallback(unsafe), assert.AssertionError)
  }
  const unsafe = equipmentMaintenanceDashboardSource.replace(
    'border: 1px solid rgba(var(--refresh-line-rgb, 6, 103, 159), 0.3956);',
    'border: 1px solid color-mix(in srgb, var(--maintenance-grid-line) 86%, transparent);',
  )
  assert.notEqual(unsafe, equipmentMaintenanceDashboardSource)
  assert.throws(() => checkMaintenanceCellFallback(unsafe), assert.AssertionError)
})

test('resolveLoadedDashboardRouteId 支持 EQUIPMENT_MAINTENANCE', () => {
  const routeId = resolveLoadedDashboardRouteId('EQUIPMENT_MAINTENANCE', equipmentRoutes, {
    base: '南昌',
    department: '南昌-SMT',
  })
  assert.equal(routeId, 'kbn09-nc-dept42-day')
})

test('MES 制程段可从 TBLSS 线体列表去重', () => {
  const lines = [
    { sscode: '23S01', processSection: '贴片' },
    { sscode: '23S02', processSection: '板测' },
    { sscode: '23S03', processSection: '贴片' },
  ]
  assert.deepEqual(distinctEquipmentMaintenanceProcessSections(lines), ['板测', '贴片'])
})

test('基地+制造部可解析 MES scope', () => {
  const scope = resolveEquipmentMaintenanceMesScope(
    { base: '惠州', department: '制造三部' },
    equipmentRoutes,
  )
  assert.deepEqual(scope, { factoryCode: 'HZ', departmentId: '3' })
})

test('制程段筛选按 TBLSS 线体 SSCODE 过滤线体列', () => {
  const tree = [
    { id: '23S01', name: '23S01', children: [{ id: '1', name: '上板机' }] },
    { id: '23S02', name: '23S02', children: [{ id: '2', name: '贴片机' }] },
    { id: '23S03', name: '23S03', children: [{ id: '3', name: 'AOI' }] },
  ]
  const tblssLines = [
    { sscode: '23S01', workshop: '制造一部', processSection: '贴片' },
    { sscode: '23S02', workshop: '制造二部', processSection: '贴片' },
    { sscode: '23S03', workshop: '制造一部', processSection: '板测' },
  ]
  const filtered = filterEquipmentMaintenanceTreeByProcessSection(tree, '贴片', tblssLines, '制造一部')
  assert.equal(filtered.length, 1)
  assert.deepEqual(filtered.map((line) => line.name), ['23S01'])
  assert.equal(filtered[0]?.children?.length, 1)
})

test('车间筛选未选制程段时按 TBLSS 线体 SSCODE 过滤线体列', () => {
  const tree = [
    { id: '23S01', name: '23S01', children: [{ id: '1', name: '上板机' }] },
    { id: '23S02', name: '23S02', children: [{ id: '2', name: '贴片机' }] },
    { id: '23S03', name: '23S03', children: [{ id: '3', name: 'AOI' }] },
  ]
  const tblssLines = [
    { sscode: '23S01', workshop: '制造一部', processSection: '贴片' },
    { sscode: '23S02', workshop: '制造二部', processSection: '贴片' },
    { sscode: '23S03', workshop: '制造一部', processSection: '板测' },
  ]
  const filtered = filterEquipmentMaintenanceTreeByProcessSection(tree, '', tblssLines, '制造一部')
  assert.equal(filtered.length, 2)
  assert.deepEqual(filtered.map((line) => line.name).sort(), ['23S01', '23S03'])
})

test('MES 筛选无匹配线体时返回空列', () => {
  const tree = [
    { id: '23S01', name: '23S01', children: [{ id: '1', name: '上板机' }] },
    { id: '23S02', name: '23S02', children: [{ id: '2', name: '贴片机' }] },
  ]
  const tblssLines = [
    { sscode: '23S01', workshop: '制造二部', processSection: '贴片' },
    { sscode: '23S02', workshop: '制造二部', processSection: '贴片' },
  ]
  const filtered = filterEquipmentMaintenanceTreeByProcessSection(tree, '贴片', tblssLines, '制造一部', {
    fullTblssLines: tblssLines,
  })
  assert.deepEqual(filtered, [])
})

test('AMS 线体不在 MES TBLSS 时不强行过滤为空', () => {
  const tree = [
    { id: '23S02', name: '23S02', children: [{ id: '1', name: '上板机' }] },
    { id: '23S04', name: '23S04', children: [{ id: '2', name: '贴片机' }] },
  ]
  const tblssLines = [
    { sscode: '11C01', workshop: '制造五部', processSection: '二检' },
    { sscode: '11F01', workshop: '制造一部', processSection: '组装' },
  ]
  const filtered = filterEquipmentMaintenanceTreeByProcessSection(tree, '', tblssLines, '制造一部', {
    fullTblssLines: tblssLines,
  })
  assert.deepEqual(filtered, tree)
})

test('服务端已按车间过滤 TBLSS 时不重复按 workshop 字段过滤', () => {
  const tree = [
    { id: '23S01', name: '23S01', children: [{ id: '1', name: '上板机' }] },
    { id: '23S02', name: '23S02', children: [{ id: '2', name: '贴片机' }] },
  ]
  const tblssLines = [
    { sscode: '23S01', workshop: '', processSection: '贴片' },
    { sscode: '23S02', workshop: '', processSection: '贴片' },
  ]
  const filtered = filterEquipmentMaintenanceTreeByProcessSection(
    tree,
    '',
    tblssLines,
    '制造一部',
    { workshopAlreadyScoped: true, fullTblssLines: tblssLines },
  )
  assert.equal(filtered.length, 2)
})

test('MES 线体尚未加载时不应把看板过滤成空列', () => {
  const tree = [{ id: '23S01', name: '23S01', children: [{ id: '1', name: '上板机' }] }]
  const filtered = filterEquipmentMaintenanceTreeByProcessSection(tree, '', [], '制造一部')
  assert.deepEqual(filtered, tree)
})

test('线体筛选按 SSCODE 只保留指定线体列', () => {
  const tree = [
    { id: '23S01', name: '23S01', children: [{ id: '1', name: '上板机' }] },
    { id: '23S02', name: '23S02', children: [{ id: '2', name: '贴片机' }] },
    { id: '23S03', name: '23S03', children: [{ id: '3', name: 'AOI' }] },
  ]
  const tblssLines = [
    { sscode: '23S01', workshop: '制造一部', processSection: '贴片' },
    { sscode: '23S02', workshop: '制造一部', processSection: '贴片' },
    { sscode: '23S03', workshop: '制造一部', processSection: '板测' },
  ]
  const filtered = filterEquipmentMaintenanceTreeByProcessSection(tree, '', tblssLines, '制造一部', {
    line: '23S02',
    fullTblssLines: tblssLines,
  })
  assert.deepEqual(filtered.map((line) => line.name), ['23S02'])
})

test('线体筛选支持多选（逗号分隔）', () => {
  const tree = [
    { id: '23S01', name: '23S01', children: [{ id: '1', name: '上板机' }] },
    { id: '23S02', name: '23S02', children: [{ id: '2', name: '贴片机' }] },
    { id: '23S03', name: '23S03', children: [{ id: '3', name: 'AOI' }] },
  ]
  const tblssLines = [
    { sscode: '23S01', workshop: '制造一部', processSection: '贴片' },
    { sscode: '23S02', workshop: '制造一部', processSection: '贴片' },
    { sscode: '23S03', workshop: '制造一部', processSection: '板测' },
  ]
  const filtered = filterEquipmentMaintenanceTreeByProcessSection(tree, '', tblssLines, '制造一部', {
    line: '23S01,23S03',
    fullTblssLines: tblssLines,
  })
  assert.deepEqual(filtered.map((line) => line.name), ['23S01', '23S03'])
  assert.deepEqual(parseEquipmentMaintenanceLineValues({ line: '23S01, 23S03' }), ['23S01', '23S03'])
})

test('线体下拉可从 TBLSS 线体列表去重', () => {
  const lines = [
    { sscode: '23S01', workshop: '制造一部', processSection: '贴片' },
    { sscode: '23S02', workshop: '制造一部', processSection: '板测' },
    { sscode: '23S03', workshop: '制造二部', processSection: '贴片' },
  ]
  assert.deepEqual(
    distinctEquipmentMaintenanceLineCodes(lines),
    ['23S01', '23S02', '23S03'],
  )
  assert.deepEqual(
    distinctEquipmentMaintenanceLineCodes(lines, { workshop: '制造一部' }),
    ['23S01', '23S02'],
  )
  assert.deepEqual(
    distinctEquipmentMaintenanceLineCodes(lines, {
      workshop: '制造一部',
      processSection: '贴片',
    }),
    ['23S01'],
  )
})

test('线体不参与 routeId 解析', () => {
  const routeId = resolveEquipmentMaintenanceRouteId(equipmentRoutes, {
    base: '惠州',
    department: '制造三部',
    line: '23S01',
  })
  assert.equal(routeId, 'kbn09-hz-dept3-day')
})

test('线体汇总按是否仍有待点检工序统计', () => {
  const tree = [
    {
      id: '23S01',
      name: '23S01',
      children: [
        { id: '1', name: '上板机', status: '点检OK' },
        { id: '2', name: '贴片机', status: '审核OK' },
      ],
    },
    {
      id: '23S02',
      name: '23S02',
      children: [
        { id: '3', name: '上板机', status: '待点检' },
        { id: '4', name: 'AOI', status: '点检OK' },
      ],
    },
    {
      id: '23S03',
      name: '23S03',
      children: [{ id: '5', name: 'SPI', status: '点检NG' }],
    },
    {
      id: '23S04',
      name: '23S04',
      children: [],
    },
  ]
  const summary = summarizeEquipmentMaintenanceLines(tree)
  assert.deepEqual(summary, {
    total: 4,
    inspectionCompleted: 2,
    pendingInspection: 2,
  })
})

test('制造部下拉展示补齐 bigsscode 且 MES 过滤仍用中文名', () => {
  assert.equal(
    formatEquipmentMaintenanceWorkshopOption({ workshop: '制造六部/惠州SMT', bigsscode: '6' }),
    '制造六部/惠州SMT · 6',
  )
  assert.equal(
    parseEquipmentMaintenanceWorkshopSelection('制造六部/惠州SMT · 6'),
    '制造六部/惠州SMT',
  )
  assert.equal(
    formatEquipmentMaintenanceWorkshopOption('制造一部'),
    '制造一部',
  )
})

test('KBN-09 线体 processes 可映射为看板设备树', () => {
  const tree = mapEquipmentMaintenanceLineRows([
    {
      sscode: '23S01',
      processes: [
        { processIndex: 1, processName: '上板机', status: '待点检' },
        { processIndex: 2, processName: '贴片机', status: '点检OK' },
      ],
    },
  ]) as Array<{ name: string; children: Array<{ name: string; status: string }> }>
  assert.equal(tree[0]?.name, '23S01')
  assert.equal(tree[0]?.children.length, 2)
  assert.equal(tree[0]?.children[0]?.name, '上板机')
  assert.equal(tree[0]?.children[0]?.status, '待点检')
})

/**
 * 回归：无效制程段不得把看板整片筛空。
 *
 * 实测缺陷（2026-09-27，NC/42 南昌-SMT，真实后端）：TBLSS 只有 `贴片`，
 * 选中 `预组` 时 —— 首帧 tblssLines 为空 → 过滤不生效 → 显示全部 14 条；
 * TBLSS 到达后过滤生效 → 无匹配 → 0 条。操作员看到「打开有数据，马上闪掉 → 暂无设备点检数据」。
 * 用户裁定：无效制程段摈弃它（显示全部线体 + 提示）。
 */
const realTblss = Array.from({ length: 14 }, (_, i) => ({
  sscode: `N4SMT${String(i + 1).padStart(2, '0')}`,
  processSection: '贴片',
  workshop: '南昌制造一部',
}))
const realTree = realTblss.map((line) => ({
  id: line.sscode,
  name: line.sscode,
  status: 'pending',
  children: [{ id: `${line.sscode}-0`, name: '设备', status: 'pending', displayStatus: 'pending' }],
}))

test('无效制程段被摈弃：TBLSS 里没有的值不参与过滤（不再筛成空）', () => {
  assert.equal(resolveEffectiveProcessSection('预组', realTblss), '', '不存在的制程段必须被摈弃')
  const lanes = filterEquipmentMaintenanceTreeByProcessSection(
    realTree as never, resolveEffectiveProcessSection('预组', realTblss), realTblss as never, '',
    { fullTblssLines: realTblss as never, line: '' },
  )
  assert.equal(lanes.length, realTree.length, `摈弃后应显示全部 ${realTree.length} 条线体，实际 ${lanes.length}`)
})

test('有效制程段仍照常过滤', () => {
  assert.equal(resolveEffectiveProcessSection('贴片', realTblss), '贴片')
  const lanes = filterEquipmentMaintenanceTreeByProcessSection(
    realTree as never, resolveEffectiveProcessSection('贴片', realTblss), realTblss as never, '',
    { fullTblssLines: realTblss as never, line: '' },
  )
  assert.equal(lanes.length, realTree.length)
})

test('TBLSS 未加载完(空)时不判定，避免把合法值误判为无效', () => {
  assert.equal(resolveEffectiveProcessSection('预组', []), '预组')
  assert.equal(resolveEffectiveProcessSection('预组', undefined), '预组')
  assert.equal(resolveEffectiveProcessSection('', realTblss), '', '未选制程段时不筛选')
})

/**
 * 反证（防止修复被撤销）：直接拿原始选中值去过滤 —— 也就是修复前的行为 ——
 * 必须仍然为 0 条，否则本回归用例就失去意义。
 */
test('反证：不过滤保护时「预组」确实会把树清成 0 条', () => {
  const lanes = filterEquipmentMaintenanceTreeByProcessSection(
    realTree as never, '预组', realTblss as never, '',
    { fullTblssLines: realTblss as never, line: '' },
  )
  assert.equal(lanes.length, 0, '若这里不是 0，说明本缺陷的成因已变，需重写本用例')
})

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} KBN-09 portal validation test(s) failed`)
}

console.log(`\n${results.length} passed`)
