import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import postcss from 'postcss'
import { resolveHmiLineDashboardPreviewQuery } from '../src/api/hmiLineDashboardPortalSnapshot.ts'
import {
  buildSmtOrgOptionsFromRoutes,
  buildSmtPortalLineDashboardQuery,
  displaySmtVisibilityValue,
  displayKbn01BigLine,
  displaySmtDepartmentValue,
  resolveOrgDepartment,
  resolveSmtDepartmentBigsscode,
  filterSmtRoutesByOrg,
  findAuthorizedSmtKbn01Route,
  getProcessSectionsFromRoutes,
  isSelectableSmtPortalCombination,
  matchesSmtOrgDimension,
  resolveAuthorizedSmtDashboardContext,
} from '../src/api/smtPortalFilters.ts'
import {
  buildSmtRouteCascadeIndex,
  hasAuthorizedPortalDataInIndex,
  querySmtCascadeOptions,
  querySmtWorkshopsWithLines,
  pickAutoProcessSection,
  hasScopedMesProcessSection,
} from '../src/api/smtRouteCascadeIndex.ts'
import {
  clearKbn01PortalCatalog,
  formatKbn01WorkshopLabel,
  primeKbn01WorkshopCatalog,
  resolveKbn01Workshop,
} from '../src/api/kbn01PortalFilters.ts'
import { isCascadeParentBlocking } from '../src/components/portal/filterPanelBehavior.ts'
import {
  kbn01ProjectOptionsFromWorkOrder,
  readKbn01SnapshotProjectOptions,
} from '../src/api/kbn01SnapshotProjectOptions.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const sampleRoutes = [
  {
    routeId: 'kbn01-hz-dep5-fa-13c01-smt',
    factoryCode: 'HZ',
    bigsscode: 'dep5',
    paramAlias: '制造五部',
    segcode: 'FA',
    segDesc: '制造一厂组装车间',
    sscode: '13C01',
    kanbanType: 'SMT',
    esdApplicable: true,
  },
  {
    routeId: 'kbn01-hz-dep5-fa2-24s04-smt',
    factoryCode: 'HZ',
    bigsscode: 'dep5',
    paramAlias: '制造五部',
    segcode: 'FA2',
    segDesc: '二期二楼组装车间',
    sscode: '24S04',
    kanbanType: 'SMT',
    esdApplicable: true,
  },
  {
    routeId: 'kbn01-hz-messmt-1q1f-34s04-smt',
    factoryCode: 'HZ',
    bigsscode: 'LCT_MESSMT',
    paramAlias: '制造六部',
    segcode: '1Q1F',
    segDesc: '三期一楼SMT车间',
    sscode: '34S04',
    kanbanType: 'SMT',
    esdApplicable: true,
  },
  {
    routeId: 'kbn01-nc-dep1-2q2f-n4smt01-smt',
    factoryCode: 'NC',
    bigsscode: 'dep1',
    paramAlias: '制造一部',
    segcode: '2Q2F',
    segDesc: '南昌制造一部车间',
    sscode: 'N4SMT01',
    kanbanType: 'SMT',
    esdApplicable: false,
  },
]

test('基地展示惠州/南昌，不把 HZ/NC 原样放进选项', () => {
  const options = buildSmtOrgOptionsFromRoutes(sampleRoutes, {})
  assert.deepEqual([...options.bases].sort(), ['南昌', '惠州'])
})

test('制造部展示 MES 账套名，大线展示 BIGLINEGROUP（制造一部/制造五部）', () => {
  const options = buildSmtOrgOptionsFromRoutes(sampleRoutes, { base: '惠州' })
  assert.deepEqual([...options.departments].sort(), ['制造五部', '惠州-制造-制造三部【二期】'])
  const majorLines = buildSmtOrgOptionsFromRoutes(sampleRoutes, {
    base: '惠州',
    department: '惠州制造一部【三期】',
  })
  assert.deepEqual(majorLines.majorLines, [])
  const dep5Major = buildSmtOrgOptionsFromRoutes(sampleRoutes, { base: '惠州', department: '制造五部' })
  assert.deepEqual(dep5Major.majorLines, ['制造五部'])
  const smtMajor = buildSmtOrgOptionsFromRoutes(sampleRoutes, { base: '惠州', department: '惠州SMT' })
  assert.deepEqual(smtMajor.majorLines, ['制造六部'])
})

test('车间展示 segDesc 中文名，不展示 FA/FA2 工段码', () => {
  const options = buildSmtOrgOptionsFromRoutes(sampleRoutes, {
    base: '惠州',
    department: '制造五部',
    majorLine: '制造五部',
  })
  assert.deepEqual([...options.workshops].sort(), ['二期二楼组装车间', '制造一厂组装车间'])
  assert.ok(!options.workshops.includes('FA'))
  assert.ok(!options.workshops.includes('FA2'))
})

test('按车间中文名筛选可命中对应路由', () => {
  const filtered = filterSmtRoutesByOrg(sampleRoutes, {
    base: '惠州',
    department: '制造五部',
    majorLine: '制造五部',
    workshop: '二期二楼组装车间',
  })
  assert.equal(filtered.length, 1)
  assert.equal(filtered[0]?.routeId, 'kbn01-hz-dep5-fa2-24s04-smt')
})

test('旧链接若仍带 segcode，筛选兼容', () => {
  const filtered = filterSmtRoutesByOrg(sampleRoutes, {
    base: 'HZ',
    department: 'dep5',
    workshop: 'FA2',
  })
  assert.equal(filtered.length, 1)
})

test('制程段从授权路由 kanbanType 推导，不依赖固定 profile 线体', () => {
  const sections = getProcessSectionsFromRoutes(
    [
      {
        routeId: 'kbn01-hz-dep5-fa2-34s04-smt',
        factoryCode: 'HZ',
        bigsscode: 'dep5',
        paramAlias: '制造五部',
        segcode: 'FA2',
        segDesc: '二期二楼组装车间',
        sscode: '34S04',
        kanbanType: 'SMT',
        esdApplicable: true,
      },
    ],
    ['SMT', 'TEST'],
  )
  assert.deepEqual(sections, ['SMT'])
})

test('级联索引：车间后出线体，线体后出工段（对齐 C#）', () => {
  const index = buildSmtRouteCascadeIndex(sampleRoutes)
  const scoped = querySmtCascadeOptions(index, {
    base: '惠州',
    department: '制造五部',
    majorLine: '制造五部',
    workshop: '二期二楼组装车间',
  }, ['SMT', 'TEST', '组装', '包装'])
  assert.deepEqual(scoped.lines, ['24S04'])
  assert.deepEqual(scoped.processSections, [])

  const withLine = querySmtCascadeOptions(index, {
    base: '惠州',
    department: '制造五部',
    majorLine: '制造五部',
    workshop: '二期二楼组装车间',
    line: '24S04',
  }, ['SMT', 'TEST', '组装', '包装'])
  assert.deepEqual(withLine.processSections, ['SMT'])
})

test('授权路由上的包装线体可通过上下文解析，不再要求静态 profile 线体', () => {
  const routes = [
    {
      routeId: 'kbn01-hz-dep5-fa2-31p2-bz',
      factoryCode: 'HZ',
      bigsscode: 'dep5',
      paramAlias: '制造五部',
      segcode: 'FA2',
      segDesc: '二期二楼组装车间',
      sscode: '31P2',
      kanbanType: 'BZ',
      esdApplicable: false,
    },
  ]
  const context = resolveAuthorizedSmtDashboardContext(
    { processSection: '包装', line: '31P2' },
    { base: '惠州', department: '制造五部', majorLine: '制造五部', workshop: '二期二楼组装车间' },
    routes,
  )
  assert.ok(context)
  assert.equal(context?.processSection, '包装')
  assert.equal(context?.line, '31P2')
  assert.equal(context?.customer, '示例客户')
})

test('有数据组合 = 授权路由存在，不依赖静态 profile 白名单', () => {
  const packagingRoute = {
    routeId: 'kbn01-hz-dep5-fa2-31p2-bz',
    factoryCode: 'HZ',
    bigsscode: 'dep5',
    paramAlias: '制造五部',
    segcode: 'FA2',
    segDesc: '二期二楼组装车间',
    sscode: '31P2',
    kanbanType: 'BZ',
    esdApplicable: false,
  }
  const routes = [...sampleRoutes, packagingRoute]
  const index = buildSmtRouteCascadeIndex(routes)
  const orgFilters = {
    base: '惠州',
    department: '制造五部',
    majorLine: '制造五部',
    workshop: '二期二楼组装车间',
  }

  const beforeLine = querySmtCascadeOptions(index, orgFilters, ['SMT', '包装'])
  assert.deepEqual([...beforeLine.lines].sort(), ['24S04', '31P2'])
  assert.deepEqual(beforeLine.processSections, [])

  const withLine = querySmtCascadeOptions(index, { ...orgFilters, line: '31P2' }, ['SMT', '包装'])
  // 工段候选来自当前车间；默认线体不再把其它工段候选清空。
  assert.deepEqual(withLine.processSections, ['包装', 'SMT'])
  assert.ok(!hasAuthorizedPortalDataInIndex(index, orgFilters, 'SMT', '31P2'))
  assert.ok(hasAuthorizedPortalDataInIndex(index, { ...orgFilters, processSection: '包装' }, '包装', '31P2'))
  assert.ok(
    isSelectableSmtPortalCombination({
      processSection: '包装',
      line: '31P2',
      orgFilters,
      authorizedRoutes: routes,
    }),
  )
})

test('LCT_MES05 路由可用制造五部别名筛选到 24S04', () => {
  const routes = [
    {
      routeId: 'kbn01-lct_mes05-24s04-smt',
      factoryCode: 'HZ',
      bigsscode: 'LCT_MES05',
      paramAlias: '制造五部',
      segcode: 'SMT2',
      segDesc: '2号楼四楼（贴片）',
      sscode: '24S04',
      kanbanType: 'SMT',
      esdApplicable: true,
    },
    {
      routeId: 'kbn01-hz-dep5-fa2-other-smt',
      factoryCode: 'HZ',
      bigsscode: 'dep5',
      paramAlias: '制造五部',
      segcode: 'FA2',
      segDesc: '二期二楼组装车间',
      sscode: 'OTHER01',
      kanbanType: 'SMT',
      esdApplicable: true,
    },
  ]
  const index = buildSmtRouteCascadeIndex(routes)
  assert.ok(matchesSmtOrgDimension(routes[0], 'department', '惠州-制造五部', routes))
  assert.ok(matchesSmtOrgDimension(routes[0], 'majorLine', '制造五部', routes))
  const wrongWorkshop = querySmtCascadeOptions(
    index,
    {
      base: '惠州',
      department: '制造五部',
      majorLine: '制造五部',
      workshop: '二期二楼组装车间',
      line: '24S04',
    },
    ['SMT'],
  )
  // 同车间其它线体的工段仍可候选，但不能据此授权跨车间线体。
  assert.deepEqual(wrongWorkshop.processSections, ['SMT'])
  assert.ok(!wrongWorkshop.lines.includes('24S04'))
  assert.ok(!hasAuthorizedPortalDataInIndex(index, {
    base: '惠州', department: '制造五部', majorLine: '制造五部', workshop: '二期二楼组装车间',
  }, 'SMT', '24S04'))
  const correctWorkshop = querySmtCascadeOptions(
    index,
    {
      base: '惠州',
      department: '惠州-制造五部',
      majorLine: '制造五部',
      workshop: '2号楼四楼（贴片）',
      line: '24S04',
    },
    ['SMT'],
  )
  assert.deepEqual(correctWorkshop.processSections, ['SMT'])
  assert.deepEqual(
    querySmtWorkshopsWithLines(index, { base: '惠州', department: '惠州-制造五部', majorLine: '制造五部' }, 'SMT'),
    ['2号楼四楼（贴片）'],
  )
  const legacyWorkshop = querySmtCascadeOptions(
    index,
    {
      base: '惠州',
      department: '惠州-制造五部',
      majorLine: '制造五部',
      workshop: '2号楼四楼（贴片） (SMT2)',
      line: '24S04',
    },
    ['SMT'],
  )
  assert.deepEqual(legacyWorkshop.processSections, ['SMT'])
})

test('组织筛选可消解重复 24S04 路由', () => {
  const routes = [
    {
      routeId: 'KBN01_LOCAL_ROUTE',
      factoryCode: 'LOCAL_FACTORY',
      bigsscode: 'LOCAL_BIGSS',
      segcode: 'LOCAL_SEG',
      sscode: '24S04',
      kanbanType: 'SMT',
    },
    {
      routeId: 'kbn01-lct_mes05-24s04-smt',
      factoryCode: 'HZ',
      bigsscode: 'LCT_MES05',
      segcode: 'SMT2',
      segDesc: '2号楼四楼（贴片）',
      sscode: '24S04',
      kanbanType: 'SMT',
    },
  ]
  const ambiguous = findAuthorizedSmtKbn01Route(routes, {
    processSection: 'SMT',
    line: '24S04',
  })
  assert.equal(ambiguous.route, null)
  assert.equal(ambiguous.reason, 'ambiguous')
  const resolved = findAuthorizedSmtKbn01Route(routes, {
    base: '惠州',
    department: '惠州-制造五部',
    majorLine: '制造五部',
    workshop: '2号楼四楼（贴片） (SMT2)',
    processSection: 'SMT',
    line: '24S04',
  })
  assert.equal(resolved.route?.routeId, 'kbn01-lct_mes05-24s04-smt')
})

test('账套代号：制造部与大线分离', () => {
  assert.equal(displaySmtDepartmentValue('LCT_MESSMT'), '惠州-制造-制造三部【二期】')
  assert.equal(displayKbn01BigLine('LCT_MESSMT'), '制造六部')
  assert.ok(matchesSmtOrgDimension(sampleRoutes[2], 'department', '惠州SMT', sampleRoutes))
  assert.ok(matchesSmtOrgDimension(sampleRoutes[2], 'majorLine', '制造六部', sampleRoutes))
})

test('同一账套下按大线过滤车间与线体（对齐 C# GetSegData/GetSSData）', () => {
  const routes = [
    {
      routeId: 'kbn01-hz-mes3hzb-pk-32vp3-bz',
      factoryCode: 'HZ',
      bigsscode: 'LCT_MES3HZB',
      paramAlias: '制造一部',
      segcode: 'PK',
      segDesc: '三期二楼包装车间',
      sscode: '32VP3',
      kanbanType: 'BZ',
      esdApplicable: false,
    },
    {
      routeId: 'kbn01-hz-mes3hzb-fa-other-smt',
      factoryCode: 'HZ',
      bigsscode: 'LCT_MES3HZB',
      paramAlias: '制造五部',
      segcode: 'FA',
      segDesc: '制造一厂组装车间',
      sscode: 'OTHER01',
      kanbanType: 'SMT',
      esdApplicable: true,
    },
  ]
  const index = buildSmtRouteCascadeIndex(routes)
  const withoutMajorLine = querySmtCascadeOptions(
    index,
    { base: '惠州', department: '惠州制造一部【三期】' },
    ['SMT', '包装'],
  )
  assert.deepEqual([...withoutMajorLine.majorLines].sort(), ['制造一部', '制造五部'])
  assert.deepEqual(withoutMajorLine.workshops, [])
  assert.deepEqual(withoutMajorLine.lines, [])

  const dep3Major1 = querySmtCascadeOptions(
    index,
    { base: '惠州', department: '惠州制造一部【三期】', majorLine: '制造一部' },
    ['SMT', '包装'],
  )
  assert.deepEqual(dep3Major1.workshops, ['三期二楼包装车间'])
  assert.deepEqual(dep3Major1.lines, [])

  const full = querySmtCascadeOptions(
    index,
    {
      base: '惠州',
      department: '惠州制造一部【三期】',
      majorLine: '制造一部',
      workshop: '三期二楼包装车间',
    },
    ['SMT', '包装'],
  )
  assert.deepEqual(full.lines, ['32VP3'])
})

test('制造部简写别名可解析为 LCT_MES3HZB', () => {
  assert.equal(resolveSmtDepartmentBigsscode('惠州制造一部三期', []), 'LCT_MES3HZB')
})

test('车间标签展示中文描述不含 segcode', () => {
  assert.equal(formatKbn01WorkshopLabel('PK', '三期二楼包装车间'), '三期二楼包装车间')
})

test('制造部展示名可解析为 MES 账套代号', () => {
  const mes3Routes = [
    ...sampleRoutes,
    {
      routeId: 'kbn01-hz-mes3hzb-pk-32vp3-bz',
      factoryCode: 'HZ',
      bigsscode: 'LCT_MES3HZB',
      paramAlias: '制造一部',
      segcode: 'PK',
      segDesc: '三期二楼包装车间',
      sscode: '32VP3',
      kanbanType: 'BZ',
      esdApplicable: false,
    },
  ]
  assert.equal(resolveSmtDepartmentBigsscode('惠州制造一部【三期】', mes3Routes), 'LCT_MES3HZB')
  assert.equal(resolveSmtDepartmentBigsscode('制造五部', sampleRoutes), 'dep5')
})

test('惠州制造一部三期 32VP3 包装路由可唯一解析', () => {
  const route32vp3 = {
    routeId: 'kbn01-hz-mes3hzb~PK~32VP3~BZKanBan',
    factoryCode: 'HZ',
    bigsscode: 'LCT_MES3HZB',
    paramAlias: '制造一部',
    segcode: 'PK',
    segDesc: '三期二楼包装车间',
    sscode: '32VP3',
    kanbanType: 'BZ',
    esdApplicable: false,
  }
  assert.equal(displaySmtDepartmentValue('LCT_MES3HZB'), '惠州-制造-制造一部【三期】')
  assert.equal(displayKbn01BigLine('LCT_MES3HZB'), '制造一部')

  const lookup = findAuthorizedSmtKbn01Route([route32vp3], {
    base: '惠州',
    department: '惠州制造一部【三期】',
    majorLine: '制造一部',
    workshop: '三期二楼包装车间',
    processSection: '包装',
    line: '32VP3',
  })
  assert.equal(lookup.route?.routeId, 'kbn01-hz-mes3hzb~PK~32VP3~BZKanBan')

  const index = buildSmtRouteCascadeIndex([route32vp3])
  const options = querySmtCascadeOptions(
    index,
    {
      base: '惠州',
      department: '惠州制造一部【三期】',
      majorLine: '制造一部',
      workshop: '三期二楼包装车间',
      line: '32VP3',
    },
    ['包装', 'SMT'],
  )
  assert.deepEqual(options.processSections, ['包装'])
})

test('resolveKbn01Workshop 不会把任意车间标签误匹配为列表第一项', () => {
  clearKbn01PortalCatalog()
  primeKbn01WorkshopCatalog('LCT_MES3HZB', '制造一部', [
    { segcode: 'PK1', segdesc: '三期三楼包装车间' },
    { segcode: 'FA1', segdesc: '三期三楼组装车间' },
    { segcode: 'PK', segdesc: '三期二楼包装车间' },
    { segcode: 'FA', segdesc: '三期二楼组装车间' },
  ])

  const pkLabel = formatKbn01WorkshopLabel('PK', '三期二楼包装车间')
  assert.equal(
    resolveKbn01Workshop('LCT_MES3HZB', '制造一部', pkLabel)?.segcode,
    'PK',
  )
  assert.equal(
    resolveKbn01Workshop('LCT_MES3HZB', '制造一部', '三期二楼包装车间')?.segcode,
    'PK',
  )
  assert.equal(
    resolveKbn01Workshop('LCT_MES3HZB', '制造一部', 'PK')?.segcode,
    'PK',
  )
  assert.equal(
    resolveKbn01Workshop('LCT_MES3HZB', '制造一部', '三期三楼包装车间 (PK1)')?.segcode,
    'PK1',
  )
})

test('同 segcode 不同账套：32VP3 在 PK 车间可选包装工段', () => {
  const routes = [
    {
      routeId: 'kbn01-hz-dep5-pk-13k01',
      factoryCode: 'HZ',
      bigsscode: 'dep5',
      paramAlias: '制造五部',
      segcode: 'PK',
      segDesc: '制造五部包装车间',
      sscode: '13K01',
      kanbanType: 'BZ',
      esdApplicable: false,
    },
    {
      routeId: 'kbn01-hz-mes3hzb~PK~32VP3~BZKanBan',
      factoryCode: 'HZ',
      bigsscode: 'LCT_MES3HZB',
      paramAlias: '制造一部',
      segcode: 'PK',
      segDesc: '三期二楼包装车间',
      sscode: '32VP3',
      kanbanType: 'BZ',
      esdApplicable: false,
    },
  ]
  const index = buildSmtRouteCascadeIndex(routes)
  const options = querySmtCascadeOptions(
    index,
    {
      base: '惠州',
      department: '惠州制造一部【三期】',
      majorLine: '制造一部',
      workshop: '三期二楼包装车间',
      line: '32VP3',
    },
    ['包装', 'SMT', '组装'],
  )
  assert.deepEqual(options.processSections, ['包装'])
})

test('岗位卡手机号字号契约：两套线体模板均 19px（2026-09-27 用户给定值）', () => {
  const dutyPanel = readFileSync(
    new URL('../src/components/dashboard/DutyStaffPanel.vue', import.meta.url),
    'utf8',
  )
  const renderer = readFileSync(
    new URL('../src/features/smt-production/ProductionDashboardRenderer.vue', import.meta.url),
    'utf8',
  )
  // 通用线体看板（DutyStaffPanel 自身规则）与 HMI 模板（.hmi-staff-panel 覆盖）统一 19px。
  const base = dutyPanel.match(/\.staff-copy small\s*\{([^}]*)\}/)?.[1] ?? ''
  const hmi = renderer.match(/\.hmi-staff-panel :deep\(\.staff-copy small\)\s*\{([^}]*)\}/)?.[1] ?? ''
  assert.match(base, /font-size:\s*19px/, '通用线体看板岗位手机号应为 19px')
  assert.match(hmi, /font-size:\s*19px/, 'HMI 线体看板岗位手机号应为 19px')
  // 两处都保留省略号截断保护，避免超长号码撑破卡片。
  assert.match(base, /text-overflow:\s*ellipsis/)
  assert.match(hmi, /color:\s*#f5f7fb/)
})

test('HMI 线体工单表不按面板高度拉伸，表头与正文固定38px', () => {
  const source = readFileSync(new URL('../src/features/smt-production/ProductionDashboardRenderer.vue', import.meta.url), 'utf8')
  const check = (text: string) => {
    const style = text.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1]
    assert.ok(style)
    const css = postcss.parse(style)
    const declarations = (selector: string) => {
      const result = new Map<string, { value: string; important: boolean }>()
      css.walkRules(rule => {
        if (!rule.selectors.includes(selector)) return
        rule.walkDecls(decl => { result.set(decl.prop, { value: decl.value, important: Boolean(decl.important) }) })
      })
      return result
    }
    const table = declarations('.hmi-work-order-panel table')
    assert.equal(table.get('height')?.value, 'auto')
    assert.equal(table.get('min-height')?.value, '0', '不能用面板最小高度摊高数据行')
    for (const cell of ['th', 'td']) {
      assert.deepEqual(declarations(`.hmi-work-order-panel ${cell}`).get('height'), { value: '38px', important: true }, '固定行高需覆盖全局皮肤')
    }
    assert.equal(declarations('.hmi-work-order-panel').get('overflow-y')?.value, 'auto', '数据多时保留面板滚动')
  }
  check(source)
  const stretched = source.replace(/(\.hmi-work-order-panel table\s*\{[^}]*min-height:)\s*0;/, '$1 100%;')
  assert.notEqual(stretched, source)
  assert.throws(() => check(stretched), assert.AssertionError)
  const unfixed = source.replace('height: 38px !important;', '')
  assert.notEqual(unfixed, source)
  assert.throws(() => check(unfixed), assert.AssertionError)
})

test('级联阻塞：requireParentValue 让禁用状态不依赖异步选项到达时序', () => {
  // 旧语义：父级没值 + 父级选项为空 → 不阻塞。组织链的中间层正是这种情况
  //（父级选项要等祖父级有值才算得出来）→ 子字段「可点可用但候选恒为空」。
  assert.equal(
    isCascadeParentBlocking({ parentValue: '', parentOptions: [] }),
    false,
    '不带标记时保持旧行为，避免影响其它看板的可选用字段',
  )
  assert.equal(
    isCascadeParentBlocking({ parentValue: '', parentOptions: [], requireParentValue: true }),
    true,
    '声明 requireParentValue 后，父级为空即禁用（即使父级选项还没算出来）',
  )
  assert.equal(
    isCascadeParentBlocking({ parentValue: '', parentOptions: ['制造一部'], requireParentValue: true }),
    true,
    '声明后不受父级选项是否已到达影响',
  )
  assert.equal(
    isCascadeParentBlocking({ parentValue: '制造一部', parentOptions: [], requireParentValue: true }),
    false,
    '父级有值时不应阻塞',
  )
  // 仍保留既有两种隐含来源，历史调用点不回归。
  assert.equal(isCascadeParentBlocking({ parentValue: '', parentRequired: true }), true)
  assert.equal(isCascadeParentBlocking({ parentValue: '', parentOptions: ['惠州-制造-SMT库'] }), true)
})

/**
 * 线体看板组织链的字段级契约（用户 2026-09-27 上报「选完筛选项加载不成功」）：
 * `基地 → 账套 → 制造部 → 车间 → 线体` 必须逐级走完，因为下一级的候选由上一级算出
 *（`querySmtCascadeOptions`：`filters.majorLine` 才产出车间、`filters.workshop` 才产出线体）。
 * 只靠「父级有没有选项」判定阻塞会让中间层的子字段在祖父级未选时仍可点可用，
 * 于是用户敲线体编码只得到「无匹配选项」、工段拿不到候选、确认永久置灰。
 * 因此这四个字段必须显式声明 requireParentValue。
 */
test('线体看板字段链契约：账套/制造部/车间/线体 均声明 requireParentValue（通用 + HMI 共用同一份字段表）', () => {
  const source = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  const start = source.indexOf('  smt_production_achievement: [')
  const end = source.indexOf('  motherboard_repair: [', start)
  assert.ok(start > 0 && end > start, 'Portal.vue 里应能定位 smt_production_achievement 字段表')
  const block = source.slice(start, end)

  for (const key of ['department', 'majorLine', 'workshop', 'line']) {
    const keyIndex = block.indexOf(`key: '${key}',`)
    assert.ok(keyIndex > 0, `字段表里应有 ${key}`)
    const nextKeyIndex = block.indexOf("key: '", keyIndex + 1)
    const fieldBlock = block.slice(keyIndex, nextKeyIndex > 0 ? nextKeyIndex : undefined)
    assert.match(
      fieldBlock,
      /requireParentValue:\s*true/,
      `${key} 必须声明 requireParentValue: true（否则父级未选时该字段可用但零候选）`,
    )
  }

  // 工段/项目依赖的是 required 的线体，不需要额外声明；工段必须保持必填。
  const processSectionIndex = block.indexOf("key: 'processSection',")
  const processSectionBlock = block.slice(processSectionIndex, block.indexOf("key: 'model',", processSectionIndex))
  assert.match(processSectionBlock, /required:\s*true/, '工段必须保持必填')

  // HMI 入口由该字段表派生（Portal.vue buildHmiLineDashboardFields），必须保留标记。
  const hmiBuilder = source.slice(
    source.indexOf('function buildHmiLineDashboardFields()'),
    source.indexOf('dashboardCodeToFields.line_body ='),
  )
  assert.doesNotMatch(
    hmiBuilder,
    /requireParentValue:\s*false/,
    'HMI 派生不得把 requireParentValue 关掉',
  )
})

/**
 * 南昌五部/二部的路由 segcode 是中文制造部名，routeId 因此带 `%XX`；按 routeId 的字符串形态
 * 过滤级联索引会把整条路由删掉，账套维度随之消失（选不到「南昌-制造-制造五部」）。
 * 级联索引必须使用**全量**授权路由；400 的真因是 routeId 被二次编码，见 `src/api/routeIdPath.ts`。
 */
test('带 %XX 的南昌路由必须产出「南昌-制造-制造五部」账套候选（#16 过滤条件已移除）', () => {
  const ncShrRoutes = [
    {
      routeId: 'kbn01-nc-shr~%E5%88%B6%E9%80%A0%E4%BA%94%E9%83%A8~N22F05~KanBanDetail',
      factoryCode: 'NC',
      bigsscode: 'LCT_MESNCSHR',
      paramAlias: '制造五部',
      segcode: '%E5%88%B6%E9%80%A0%E4%BA%94%E9%83%A8',
      segDesc: '制造五部',
      sscode: 'N22F05',
      kanbanType: 'SMT',
      esdApplicable: true,
      sourceSystemCode: 'MES_ORACLE_NC_RY',
    },
  ]
  const index = buildSmtRouteCascadeIndex(ncShrRoutes)
  const options = querySmtCascadeOptions(index, { base: '南昌' }, ['SMT'])
  assert.deepEqual(options.departments, ['南昌-制造-制造五部'])

  // 反向锁：Portal.vue 不得按 routeId 是否带 `%` 过滤级联索引
  //（按字符串形态整条删路由会连带把账套维度删掉）。
  const source = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(
    source,
    /buildSmtRouteCascadeIndex\(routes\.filter\(/,
    '级联索引必须用全量授权路由，不能再 filter 掉 routeId 带 % 的路由',
  )
})

test('SQL 工段编码 0..7 覆盖八个工段，覆盖看板类型及静态线体表', () => {
  const sections = ['贴片', '板测', '预组', '组装', '二检', '老化', '包装', '入库']
  for (const [code, section] of sections.entries()) {
    const routes = ['ZZ', 'SMT', 'BZ', 'BC', 'EC', 'TH', 'LH', 'DM'].map((kanbanType) => ({
      ...sampleRoutes[2]!, routeId: `sql-${code}-${kanbanType}`, sscode: '22F03', kanbanType,
      processSectionCode: String(code), processSectionName: section,
    }))
    const index = buildSmtRouteCascadeIndex(routes, true)
    const filters = { base: '惠州', department: '惠州SMT', majorLine: '制造六部', workshop: '三期一楼SMT车间', line: '22F03' }
    const options = querySmtCascadeOptions(index, filters, [])
    assert.deepEqual(options.processSections, [section])
    assert.deepEqual(getProcessSectionsFromRoutes(routes, [], undefined, true), [section])
    assert.equal(hasScopedMesProcessSection(index, filters), true)
    assert.equal(pickAutoProcessSection(options.processSections, '22F03', filters.workshop, true), section)
  }
})

test('同名线体在不同帐套/车间取各自 SQL 工段；路由解析不跨筛选范围兜底', () => {
  const routes = [
    { ...sampleRoutes[2]!, routeId: 'sql-hz', sscode: 'SAME', kanbanType: 'SMT', processSectionCode: '0' },
    { ...sampleRoutes[3]!, routeId: 'sql-nc', sscode: 'SAME', kanbanType: 'BZ', processSectionCode: '6' },
  ]
  const index = buildSmtRouteCascadeIndex(routes, true)
  assert.deepEqual(querySmtCascadeOptions(index, { base: '惠州', workshop: '三期一楼SMT车间', line: 'SAME' }, []).processSections, ['贴片'])
  assert.deepEqual(querySmtCascadeOptions(index, { base: '南昌', workshop: '南昌制造一部车间', line: 'SAME' }, []).processSections, ['包装'])
  assert.equal(findAuthorizedSmtKbn01Route(routes, { base: '惠州', line: 'SAME', processSection: '包装' }, true).route, null)
  assert.equal(findAuthorizedSmtKbn01Route(routes, { base: '南昌', line: 'SAME', processSection: '包装' }, true).route?.routeId, 'sql-nc')
})

test('SQL 空值/未知编码不回退到静态表或 kanbanType，中文工段仍选择原快照类型', () => {
  for (const code of [null, '', '9']) {
    const routes = [{ ...sampleRoutes[2]!, sscode: '22F03', processSectionCode: code }]
    const options = querySmtCascadeOptions(buildSmtRouteCascadeIndex(routes, true), { base: '惠州', workshop: '三期一楼SMT车间', line: '22F03' }, [])
    assert.deepEqual(options.lines, ['22F03'], '工段无 SQL 映射不能减少原授权线体候选')
    assert.deepEqual(options.processSections, [])
    assert.equal(findAuthorizedSmtKbn01Route(routes, { line: '22F03', processSection: 'SMT' }, true).route, null)
  }
  const route = { ...sampleRoutes[2]!, processSectionCode: '0' }
  assert.equal(findAuthorizedSmtKbn01Route([route], { line: route.sscode, processSection: '贴片' }, true).route?.routeId, route.routeId)
  assert.equal(resolveAuthorizedSmtDashboardContext({ processSection: '贴片', line: route.sscode }, {}, [route], true)?.processSection, 'SMT')
})

test('旧服务器缺失 MES 工段字段时保留原级联兼容行为', () => {
  const route = { ...sampleRoutes[2]!, sscode: 'NEW-LINE' }
  const filters = { base: '惠州', workshop: '三期一楼SMT车间', line: route.sscode }
  const index = buildSmtRouteCascadeIndex([route])
  const options = querySmtCascadeOptions(index, filters, [])
  assert.deepEqual(options.lines, ['NEW-LINE'])
  assert.deepEqual(options.processSections, ['SMT'])
  assert.equal(hasScopedMesProcessSection(index, filters), false)
  assert.equal(findAuthorizedSmtKbn01Route([route], { line: route.sscode, processSection: 'SMT', workshop: '旧链接不存在的车间' }).route?.routeId, route.routeId, '旧字段缺失时保留原全局唯一候选兼容')
  const unmappedLegacy = querySmtCascadeOptions(buildSmtRouteCascadeIndex([{ ...route, kanbanType: 'LH' }]), filters, [])
  assert.deepEqual(unmappedLegacy.lines, [])
  assert.deepEqual(unmappedLegacy.processSections, [])
})

test('新 MES 字段仅 KBN01 显式启用，HMI 与共享默认保持旧工段和路由', () => {
  const route = { ...sampleRoutes[2]!, routeId: 'hmi-existing-smt', sscode: 'NEW-LINE', processSectionCode: '6' }
  const filters = { base: '惠州', workshop: '三期一楼SMT车间', line: route.sscode, processSection: 'SMT' }
  for (const dashboardCode of ['line_body', 'hmi_line_dashboard']) {
    const query = buildSmtPortalLineDashboardQuery(filters, { dashboardCode, routes: [route] })
    assert.equal(query.routeId, route.routeId, 'HMI retains its kanbanType-based route selection')
    assert.equal(query.attendance, undefined, 'HMI must not inject the legacy attendance default')
    assert.equal(query.attendanceStandard, undefined, 'HMI must not inject the legacy standard-attendance default')
    assert.equal(query.dailyTarget, undefined, 'HMI must not inject the legacy daily-target default')
    assert.equal(query.hourlyStandardOutput, undefined, 'HMI must not inject the legacy hourly-output default')
  }
  const packaging = { ...route, routeId: 'general-packaging', kanbanType: 'BZ' }
  for (const dashboardCode of ['smt_production_achievement', 'line_body_wip']) {
    const staleSection = buildSmtPortalLineDashboardQuery(filters, { dashboardCode, routes: [route, packaging] })
    assert.equal(staleSection.routeId, undefined, 'KBN01 must reject a section inconsistent with its MES code')
    const query = buildSmtPortalLineDashboardQuery({ ...filters, processSection: '包装' }, { dashboardCode, routes: [route, packaging] })
    assert.equal(query.routeId, packaging.routeId, 'KBN01 keeps the correct existing metric type')
  }
  const legacy = querySmtCascadeOptions(buildSmtRouteCascadeIndex([route]), filters, [])
  assert.deepEqual(legacy.processSections, ['SMT'])
  assert.equal(hasScopedMesProcessSection(buildSmtRouteCascadeIndex([route]), filters), false)
  const general = querySmtCascadeOptions(buildSmtRouteCascadeIndex([route], true), filters, [])
  assert.deepEqual(general.processSections, ['包装'])
  assert.equal(route.processSectionCode, '6', 'shared MES metadata remains intact')
})

test('HMI 直达链接不注入旧展示参数默认值', () => {
  const query = resolveHmiLineDashboardPreviewQuery({
    routeQuery: { base: '惠州', line: '32F13', processSection: '组装', routeId: 'hmi-direct-link' },
  })
  assert.equal(query.customer, '示例客户')
  assert.equal(query.line, '32F13')
  assert.equal(query.attendance, undefined, 'direct HMI links must not seed attendance')
  assert.equal(query.attendanceStandard, undefined, 'direct HMI links must not seed standard attendance')
  assert.equal(query.dailyTarget, undefined, 'direct HMI links must not seed the daily target')
  assert.equal(query.hourlyStandardOutput, undefined, 'direct HMI links must not seed hourly output')
})

test('显示开关从链接恢复中文，重复确认仍保留原来的显示或隐藏状态', () => {
  for (const [raw, label, queryValue] of [
    ['true', '显示', 'true'],
    ['false', '隐藏', 'false'],
    ['显示', '显示', 'true'],
    ['隐藏', '隐藏', 'false'],
    ['不显示', '不显示', 'false'],
    ['1', '显示', 'true'],
    ['0', '隐藏', 'false'],
    ['show', '显示', 'true'],
    ['hide', '隐藏', 'false'],
    ['', '', 'true'],
  ]) {
    assert.equal(displaySmtVisibilityValue(raw), label)
    for (const dashboardCode of ['smt_production_achievement', 'line_body_wip']) {
      for (const value of [raw, displaySmtVisibilityValue(raw)]) {
        const query = buildSmtPortalLineDashboardQuery({
          showDeploymentPoint: value,
          showEsd: value,
          showEnvironment: value,
          showTop3: value,
        }, { dashboardCode, routes: [] })
        assert.equal(query.showDeploymentPoint, queryValue)
        assert.equal(query.showEsd, queryValue)
        assert.equal(query.showEnvironment, queryValue)
        assert.equal(query.showTop3, queryValue)
      }
    }
  }
  assert.equal(displaySmtVisibilityValue(undefined), '')
})

test('项目候选取当前线体快照工单：客户项目名 → 通用机型 → 项目号 → 制造机型', () => {
  // 34S08 SMT 真实快照（sf-b2b05cb1）的项目字段。
  const options = readKbn01SnapshotProjectOptions({
    components: {
      workOrderSnapshot: {
        projectCode: 'M851',
        customerProjectName: 'P15XR1',
        longcheerModel: 'HMI_M851_B22',
        generalModelName: 'P15X',
      },
    },
  } as never)
  assert.deepEqual(options, ['P15XR1', 'P15X', 'M851', 'HMI_M851_B22'])
})

test('项目候选兼容顶层 workOrderSnapshot 并忽略空值/大小写重复', () => {
  const options = readKbn01SnapshotProjectOptions({
    workOrderSnapshot: {
      projectCode: 'M851',
      customerProjectName: 'm851',
      longcheerModel: '  ',
      generalModelName: '',
    },
  } as never)
  // 去重保留首次出现的展示形式（客户项目名在项目号之前）。
  assert.deepEqual(options, ['m851'])
  assert.deepEqual(readKbn01SnapshotProjectOptions(null), [])
  assert.deepEqual(kbn01ProjectOptionsFromWorkOrder(undefined), [])
})

test('通用候选与看板显示同序，空维护回已解析项目且不展示原始复合串', () => {
  const workOrder = {
    customerProjectName: 'Customer,FullAlias', generalModelName: 'General,FullAlias',
    projectCode: 'M498', productConfig: 'OLD_ALIAS,', longcheerModel: 'DHI_M498_D01_主板',
  }
  assert.deepEqual(kbn01ProjectOptionsFromWorkOrder(workOrder, 'GENERAL'),
    ['Customer,FullAlias', 'General,FullAlias', 'M498'])
  assert.deepEqual(kbn01ProjectOptionsFromWorkOrder({ ...workOrder, customerProjectName: ' ', generalModelName: '' }, 'GENERAL'),
    ['M498'])
  assert.deepEqual(kbn01ProjectOptionsFromWorkOrder({ ...workOrder, customerProjectName: '', generalModelName: '', projectCode: '' }, 'GENERAL'),
    [])
  assert.deepEqual(kbn01ProjectOptionsFromWorkOrder({ ...workOrder, customerProjectName: '', generalModelName: undefined }, 'GENERAL'),
    ['OLD_ALIAS', 'M498'])
  assert.deepEqual(readKbn01SnapshotProjectOptions({ workOrderSnapshot: { ...workOrder, customerProjectName: '', generalModelName: '' } } as never, 'GENERAL'),
    ['M498'])
})

/**
 * 用户 2026-11-03 报案：线体看板-HMI 的「机型」不支持多选与模糊查询。
 * 契约：HMI 派生表把机型改写成多选 + 可搜索（复用 FilterPanel 的 MultiCombobox 分支），
 * 保留「请选择机型」文案与 dependsOn=line；写回链接仍是逗号拼接的单值字符串。
 */
test('HMI 机型声明多选 + 模糊查询，且保留依赖线体与原文案', () => {
  const source = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  const builder = source.slice(
    source.indexOf('function buildHmiLineDashboardFields()'),
    source.indexOf('dashboardCodeToFields.line_body ='),
  )
  const modelBlock = builder.slice(builder.indexOf("field.key === 'model'"), builder.indexOf("} as const : {}"))
  assert.ok(modelBlock, 'HMI 派生表里应有机型字段的覆写块')
  assert.match(modelBlock, /fieldType:\s*'select'/, '机型必须改成 select 才能走多选分支')
  assert.match(modelBlock, /multiple:\s*true/, '机型必须声明 multiple: true')
  assert.match(modelBlock, /searchable:\s*true/, '机型必须声明 searchable: true（键盘 icon → 模糊查询入口）')
  assert.match(modelBlock, /placeholder:\s*'请选择机型'/, '保留原文案「请选择机型」')
  assert.match(builder, /field\.key === 'model'[\s\S]*?dependsOn/, '机型覆写块必须保持 dependsOn 语义')
  assert.doesNotMatch(modelBlock, /dependsOn:\s*undefined/, '不得把机型的上级依赖去掉')
})

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(`${item.ok ? 'ok' : 'not ok'} - ${item.name}${item.message ? `: ${item.message}` : ''}`)
}
if (failed.length > 0) {
  process.exitCode = 1
}
