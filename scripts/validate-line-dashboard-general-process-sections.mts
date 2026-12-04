import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { ref } from 'vue'
import {
  getLineDashboardGeneralProcessSections,
  getLineDashboardGeneralWorkshopSections,
  resolveLineDashboardGeneralProcessSection,
  usesLineDashboardGeneralProcessSections,
} from '../src/api/lineDashboardGeneralRoutes.ts'
import {
  buildSmtRouteCascadeIndex,
  entryMatchesKeys,
  querySmtCascadeOptions,
} from '../src/api/smtRouteCascadeIndex.ts'
import { copyRecord } from '../src/utils/plainRecord.ts'
import { normalizeKbn01RouteValue } from '../src/utils/smtRouteMetadata.ts'
import type { DashboardRouteRecord } from '../src/api/dashboardSnapshots.ts'

const values = {
  base: '惠州', department: '惠州-制造-制造一部【二期2&3楼】',
  majorLine: '制造一部', workshop: '二期二楼组装车间', line: 'NEW-LINE', processSection: '',
}
/** HMI 的车间是 C# zkkbsscode 分组名，不是 TBLSEG 的 segDesc。 */
const HMI_WORKSHOP = '测试车间（组装）'
const route: DashboardRouteRecord = {
  routeId: 'general-new-line', sscode: 'NEW-LINE', processSectionCode: 3, processSectionName: '组装',
}
const mismatchedRoute = {
  ...route, factoryCode: 'HZ', bigsscode: 'MES_HZ_MD1', paramAlias: 'MD1', segcode: 'UNKNOWN_WORKSHOP',
}
let passed = 0
async function test(name: string, run: () => unknown): Promise<void> {
  await run()
  console.log(`ok - ${name}`)
  passed++
}

await test('最小目录字段、数字工段编码及线体大小写均能解析', () => {
  assert.equal(resolveLineDashboardGeneralProcessSection([route], { ...values, line: ' new-line ' }), '组装')
  assert.deepEqual(getLineDashboardGeneralProcessSections([route], values), [{ code: '3', name: '组装' }])
})
await test('组织编码与展示名不一致时保留线体匹配', () => {
  assert.equal(resolveLineDashboardGeneralProcessSection([mismatchedRoute], values), '组装')
})
await test('组织展示名和编码都能消歧同码线体', () => {
  const routes = [
    { ...route, factoryCode: 'HZ', workshopName: values.workshop },
    { ...route, routeId: 'nc', factoryCode: 'NC', workshopName: '其他车间', processSectionCode: '6', processSectionName: '包装' },
  ]
  assert.equal(resolveLineDashboardGeneralProcessSection(routes, values), '组装')
  assert.equal(resolveLineDashboardGeneralProcessSection(routes, { line: 'NEW-LINE', base: 'NC' }), '包装')
  assert.equal(resolveLineDashboardGeneralProcessSection(routes, { ...values, base: '未知基地' }), '组装')
})
await test('同线体多工段仍须手选；重复目录记录只算一个工段', () => {
  assert.equal(resolveLineDashboardGeneralProcessSection([route, { ...route, routeId: 'duplicate' }], values), '组装')
  assert.equal(resolveLineDashboardGeneralProcessSection([
    mismatchedRoute,
    { ...mismatchedRoute, routeId: 'other', processSectionCode: '6', processSectionName: '包装' },
  ], values), '')
})
await test('线体必须精确命中，无目录工段且无类型映射时保持空值', () => {
  assert.equal(resolveLineDashboardGeneralProcessSection([route], { ...values, line: 'NEW' }), '')
  assert.equal(resolveLineDashboardGeneralProcessSection([route], { ...values, line: '' }), '')
  assert.equal(resolveLineDashboardGeneralProcessSection([{ ...route, processSectionCode: null }], values), '组装')
  const incomplete = { ...route, sscode: 'UNMAPPED-LINE', processSectionCode: null, processSectionName: '' }
  assert.equal(resolveLineDashboardGeneralProcessSection([incomplete], { ...values, line: 'UNMAPPED-LINE' }), '')
  assert.equal(resolveLineDashboardGeneralProcessSection([
    { ...incomplete, kanbanType: 'ZZ' },
  ], { ...values, line: 'UNMAPPED-LINE' }), '组装')
})
await test('仅通用/HMI 线体入口使用目录工段', () => {
  for (const code of ['smt_production_achievement', 'line_body', 'hmi_line_dashboard']) {
    assert.equal(usesLineDashboardGeneralProcessSections(code), true)
  }
  for (const code of ['zero_defect', 'personnel_qualification']) {
    assert.equal(usesLineDashboardGeneralProcessSections(code), false)
  }
})

// 执行 Portal 的实际函数，替代 HTTP 和外围 UI，验证异步回填与级联的组合行为。
const portalSource = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
const script = portalSource.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
const sourceFile = ts.createSourceFile('Portal.ts', script, ts.ScriptTarget.Latest, true)
const functionNames = new Set([
  'autoSelectLineDashboardGeneralProcessSection', 'refreshSmtCascadeOptions',
  'pruneInvalidSmtCascadeSelections', 'resolveSmtOracleBackedOptions', 'initSmtCascade', 'clearSmtRouteMetadata',
  // 逐级（基地 → 账套）路径：本用例让 /bases 返回 404，仍然走全量清单兜底。
  'initSmtStepwiseCascade', 'completeSmtCascadeInitialization', 'loadSmtStepwiseDepartments',
  'isSmtStepwiseCascade', 'resolveSmtStepwiseBigsscode', 'mergeSmtScopedRoutes',
  // HMI 中控 zkkbsscode 车间目录：车间 → 线体/工段
  'ensureSmtHmiWorkshops', 'loadSmtHmiWorkshops', 'clearSmtHmiWorkshops',
  'selectedHmiWorkshop', 'hmiWorkshopLines', 'hmiRoutableLineSet',
  'resolveHmiWorkshopProcessSection', 'resolveHmiBigsscodeFromRoutes',
  // 合入源目录后 initSmtCascade 的兜底取数按该函数换算帐套（跨账套路由匹配）。
  'resolveSmtFallbackFetchBigsscode',
])
const functions = sourceFile.statements.filter((statement) =>
  ts.isFunctionDeclaration(statement) && statement.name && functionNames.has(statement.name.text),
)
assert.equal(functions.length, functionNames.size)
const program = ts.transpileModule(`
let pruningSmtCascadeSelections = false;
let cachedAuthorizedProcessSections = null;
let smtCascadeRequestId = 0;
let smtCascadePanelEpoch = 0;
let smtCascadeLoadingDashboardCode;
let smtCascadeUserChangedKeys = new Set(['line']);
let smtStepwiseScopedRouteKeys = new Set();
const smtStepwiseBases = ref([]);
const smtStepwiseDepartments = ref([]);
const HMI_LINE_DASHBOARD_CODES = new Set(['line_body', 'hmi_line_dashboard']);
const isHmiLineDashboard = (code) => Boolean(code && HMI_LINE_DASHBOARD_CODES.has(code));
const HMI_WORKSHOP_PROCESS_SECTIONS = ${JSON.stringify({
  贴片: 'SMT', SMT: 'SMT', 板测: 'TEST', 预组: '预组段', 组装: '组装', 二检: '二测', 包装: '包装', 维修: '维修',
})};
const smtHmiWorkshops = ref([]);
let smtHmiWorkshopScopeKey = '';
let smtHmiWorkshopRequestId = 0;
let smtHmiWorkshopRetryTimer;
${functions.map((statement) => statement.getText(sourceFile)).join('\n')}
globalThis.programmatic = () => pruningSmtCascadeSelections;
`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText

function harness(
  code: string,
  load: () => Promise<DashboardRouteRecord[]> = async () => [mismatchedRoute],
  initialValues: Record<string, string> = values,
) {
  const kbnRoute = {
    ...route, factoryCode: 'HZ', bigsscode: 'LCT_MESPROD', paramAlias: '制造一部',
    segcode: 'FA2', segDesc: values.workshop, kanbanType: 'ZZ', esdApplicable: false,
  }
  const state = {
    selectedDashboard: ref({ code }), filterValues: ref({ ...initialValues }),
    lineDashboardGeneralRoutes: ref<DashboardRouteRecord[]>([]),
    smtRouteCascadeIndex: ref(buildSmtRouteCascadeIndex([kbnRoute] as never, true)),
    authorizedSmtRoutes: ref([]), smtCascadeOptions: ref({}),
    smtOracleCascade: ref({ majorLines: [], workshops: [], lines: [] }),
    smtOracleCascadeLoading: ref(0), filterOptionsLoading: ref({}), filterOptionsError: ref({}),
    ensureLineDashboardGeneralRoutes: async () => {
      const routes = await load()
      state.lineDashboardGeneralRoutes.value = routes
      return routes
    },
    getAuthCacheNamespace: () => 'process-section-test-session',
    ref,
    // 老后端：逐级端点未部署 → 初始化回落到全量清单（本用例验证的就是那条路径）。
    fetchKbn01Bases: async () => ({ status: 404, data: null, error: { code: 'NOT_DEPLOYED', message: '' } }),
    fetchKbn01Departments: async () => ({ status: 404, data: null, error: { code: 'NOT_DEPLOYED', message: '' } }),
    resolveKbn01BaseCode: (selected: string) => selected,
    resolveKbn01CascadeDepartmentBigsscode: () => 'LCT_MESPROD',
    fetchKbn01HmiWorkshops: async () => ({
      status: 200,
      data: [{
        segcode: 'HMI-SEG', paramCode: HMI_WORKSHOP, processName: '组装',
        ssCodes: values.line, sourceSystemCode: 'MES_ORACLE_HZ_MD1',
      }],
      error: null,
    }),
    loadKbn01HmiScopedRoutes: async () => [],
    showFilterPanel: ref(true),
    entryMatchesKeys, normalizeKbn01RouteValue,
    toUserFacingFilterError: (error: unknown) => String(error),
    copyRecord, querySmtCascadeOptions, buildSmtRouteCascadeIndex,
    usesLineDashboardGeneralProcessSections, getLineDashboardGeneralProcessSections, getLineDashboardGeneralWorkshopSections,
    resolveLineDashboardGeneralProcessSection, queueMicrotask, console,
    isSmtLineDashboard: usesLineDashboardGeneralProcessSections,
    isKbn01SmtPortalDashboardCode: () => true,
    getAuthorizedApiProcessSections: () => ['组装'],
    fetchKbn01Routes: async () => ({ data: [kbnRoute] }),
    getSmtCustomersForDashboard: () => [],
    clearFilterOptionsError: () => {},
    restoreSmtOracleCascadeFilters: async () => {},
    // 「项目」候选来自线体快照工单，与本用例（级联工段回填）无关，保持空实现。
    smtSnapshotProjectOptions: ref({ routeId: '', options: [], loadedAt: 0 }),
    resolveSmtSnapshotProjectRouteId: () => '',
    scheduleSmtSnapshotProjectOptions: () => {},
    resetSmtSnapshotProjectOptions: () => {},
    pickAutoProcessSection: () => { throw new Error('目录工段不应回退静态表') },
  }
  const context = vm.createContext(state)
  vm.runInContext(program, context)
  return context
}

for (const code of ['smt_production_achievement', 'line_body', 'hmi_line_dashboard']) {
  const isHmi = code === 'line_body' || code === 'hmi_line_dashboard'
  await test(`${code} 初始化恢复及反复级联刷新保留工段`, async () => {
    const ctx = harness(code, undefined, isHmi ? { ...values, workshop: HMI_WORKSHOP } : values)
    await ctx.initSmtCascade()
    await new Promise((resolve) => setTimeout(resolve, 10))
    for (let i = 0; i < 20; i++) ctx.refreshSmtCascadeOptions()
    assert.equal(ctx.filterValues.value.line, values.line)
    assert.equal(ctx.filterValues.value.processSection, '组装')
    assert.deepEqual([...ctx.smtCascadeOptions.value.processSections], ['组装'])
  })
  if (isHmi) {
    await test(`${code} 车间目录带出线体与工段（C# zkkbsscode）`, async () => {
      const ctx = harness(code, undefined, { ...values, workshop: HMI_WORKSHOP })
      await ctx.initSmtCascade()
      await new Promise((resolve) => setTimeout(resolve, 10))
      assert.deepEqual([...ctx.smtCascadeOptions.value.workshops], [HMI_WORKSHOP])
      assert.deepEqual([...ctx.smtCascadeOptions.value.lines], [values.line])
      assert.equal(ctx.filterValues.value.processSection, '组装')
    })
  } else {
    await test(`${code} 切换线体立即回填且走程序性赋值守卫`, async () => {
      const ctx = harness(code)
      let guarded = false
      ctx.queueMicrotask = (callback: () => void) => {
        guarded ||= ctx.programmatic()
        queueMicrotask(callback)
      }
      await ctx.autoSelectLineDashboardGeneralProcessSection(code, { ...values })
      assert.equal(ctx.filterValues.value.processSection, '组装')
      assert.equal(guarded, true)
      assert.equal(ctx.programmatic(), false)
    })
  }
}
await test('慢响应不能覆盖新选线体、组织或看板', async () => {
  for (const key of ['line', 'department', 'dashboard']) {
    let release!: (routes: DashboardRouteRecord[]) => void
    const pending = new Promise<DashboardRouteRecord[]>((resolve) => { release = resolve })
    const ctx = harness('line_body', () => pending)
    const selection = ctx.autoSelectLineDashboardGeneralProcessSection('line_body', { ...values })
    if (key === 'dashboard') ctx.selectedDashboard.value = { code: 'zero_defect' }
    else ctx.filterValues.value[key] = 'another-selection'
    release([mismatchedRoute])
    await selection
    assert.equal(ctx.filterValues.value.processSection, '')
  }
})
await test('两个暂不修改的看板不请求工段目录、不回填', async () => {
  for (const code of ['zero_defect', 'personnel_qualification']) {
    const ctx = harness(code, async () => { throw new Error('不应请求目录') })
    await ctx.autoSelectLineDashboardGeneralProcessSection(code, { ...values })
    assert.equal(ctx.filterValues.value.processSection, '')
  }
})
console.log(`\n${passed} 项通过`)
