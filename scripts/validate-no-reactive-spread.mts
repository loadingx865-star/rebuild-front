/**
 * 门禁：门户/筛选链路上**不许对响应式对象使用对象展开语法**（`{ ...x.value }` / `{ ...props.y }`），
 * 一律走 `copyRecord()`（`Object.keys` + 下标读取）。
 *
 * ── 为什么需要它 ────────────────────────────────────────────────────────
 *
 * 2026-09-30 现场实测（Chrome 73 机顶盒 + legacy 包）：**同一次同步执行**里
 *
 *     Object.keys(out).length        // 15
 *     Object.keys({ ...out }).length // 0        ← 展开一个响应式对象得到空对象
 *
 * 差分实验反过来印证：把那一列的 getter 返回值换成普通对象浅拷贝，同一个写入点立刻
 * 从「只写进 4 个空键」变成「16 键全保」。后果链条正是挡住客户的死循环：
 *
 *     `{ ...filterValues.value }` = {} ⇒ 级联「清下游」没有对象可清 ⇒
 *     只写回 4 个空键 ⇒ 面板 14 行变空 ⇒ 每填一行清一片 ⇒ 两个必选项永远不能共存 ⇒
 *     「确认」永久置灰
 *
 * 机理报告自己标了「未闭合」，所以应用侧**不依赖它**：全部改成显式自有键拷贝。
 * 这条门禁保证以后不会有人改回展开语法（改回去在真机上就是静默失效，本地看不出来）。
 *
 * 用法：`npm run test:no-reactive-spread`
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { reactive } from 'vue'
import { copyRecord } from '../src/utils/plainRecord.ts'
import { applyPasteHeadFilterChange, SMT_PASTE_HEAD_ACCOUNT_SETS } from '../src/api/kbn10UsageMapping.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), 'utf8')

/**
 * 去掉注释再断言 —— 否则「不要写成 `{ ...input.values, ... }`」这种**说明文字**会被当成违规。
 * （本仓库的注释里经常原样引用被禁写法，这个坑自己先踩了一次。）
 */
const stripComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const portal = read('src/views/Portal.vue')
const filterPanel = read('src/components/portal/FilterPanel.vue')
const filterPanelBehavior = read('src/components/portal/filterPanelBehavior.ts')
const plainRecord = read('src/utils/plainRecord.ts')
const pasteHeadMapping = read('src/api/kbn10UsageMapping.ts')
const feederDashboard = read('src/views/dashboard/FeederMaintenanceDashboard.vue')

function checkFeederSnapshotRows(source: string, emptyOwnKeys = false): void {
  const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script, '缺少 Feeder script')
  const ast = ts.createSourceFile('feeder.ts', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const watcher = ast.statements.find((node) => ts.isExpressionStatement(node)
    && ts.isCallExpression(node.expression)
    && node.expression.expression.getText(ast) === 'watch'
    && node.expression.arguments[0]?.getText(ast) === 'apiSnapshot.data')
  assert.ok(watcher, '缺少 Feeder 快照 watch')
  const row = {
    feederCode: 'KT8FL L98438', area: '34S01', station: '4-14',
    maintenanceTime: '06-15', maintainer: '李勇', remainingCount: 0, remainingDays: -2,
  }
  const warning = reactive(row)
  const overdue = reactive({ ...row, feederCode: 'KT8FL E71571', remainingCount: null, remainingDays: null })
  // 模拟「枚举未得到字段，但直接读取仍有值」的复制故障，不代表已复现现场内核机理。
  const inputRow = <T extends object>(item: T): T => emptyOwnKeys
    ? new Proxy(item, { ownKeys: () => [] }) : item
  const warningOutput = { value: [] }
  const overdueOutput = { value: [] }
  runInNewContext(ts.transpileModule(watcher.getText(ast), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText, {
    apiSnapshot: { data: {} },
    watch: (_source: unknown, callback: (data: unknown) => void) => callback({
      warningList: [inputRow(warning)], overdueList: [inputRow(overdue)],
      statusOverview: {}, lineStatistics: [], specStatistics: [],
    }),
    dataLoadedAt: {}, applyDashboardSourceUpdatedAt: () => {}, refreshDetailTableLayouts: () => {},
    statusOverview: {}, lineStatistics: {}, specStatistics: {},
    warningList: warningOutput, overdueList: overdueOutput,
  })
  assert.deepEqual(JSON.parse(JSON.stringify(warningOutput.value)), [row])
  assert.deepEqual(JSON.parse(JSON.stringify(overdueOutput.value)), [{
    ...row, feederCode: 'KT8FL E71571', remainingCount: 0, remainingDays: 0,
  }])
  assert.equal(overdue.remainingCount, null, '不得修改快照原行')
  assert.equal(overdue.remainingDays, null, '不得修改快照原行')
}

/** 门户里那些「持有普通记录对象」的响应式引用。 */
const RECORD_REFS = [
  'filterValues',
  'filterOptionsError',
  'confirmedFilterValues',
  'confirmedPreviewQuery',
  'workOrderSnapshotLoading',
  'smtOracleCascade',
  'filterOptionsLoading',
  'zeroDefectOracleRaw',
  'workOrderSnapshotHint',
  'routeCascadeOptionsCache',
  'previewQuery',
  'filterPanelOpenSnapshot',
]

test('copyRecord 的实现本身不许用展开语法（否则等于没换）', () => {
  const body = plainRecord.slice(plainRecord.indexOf('export function copyRecord'))
  assert.ok(!/\.\.\./.test(body.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n')),
    'copyRecord 的实现里出现了展开语法')
  assert.match(body, /Object\.keys\(/)
})

test('copyRecord 对响应式对象给出与 Object.keys 一致的键集', () => {
  const source = reactive({ a: '1', b: '2', c: '3' })
  const copied = copyRecord(source)
  assert.deepEqual(Object.keys(copied), ['a', 'b', 'c'])
  assert.equal(copied.b, '2')
  // 必是普通对象（不是代理）：原型链上直接就是 Object.prototype
  assert.equal(Object.getPrototypeOf(copied), Object.prototype)
})

test('copyRecord 能容忍空值（对应 `{ ...undefined }` 的语义）', () => {
  assert.deepEqual(copyRecord(undefined), {})
  assert.deepEqual(copyRecord(null), {})
})

test('Portal.vue：持有记录的引用一律用 copyRecord 展开', () => {
  const portalCode = stripComments(portal)
  for (const name of RECORD_REFS) {
    const direct = new RegExp(`\\.\\.\\.${name}\\.value\\b`)
    assert.ok(
      !direct.test(portalCode),
      `src/views/Portal.vue 里仍有 \`...${name}.value\` —— 改成 \`...copyRecord(${name}.value)\``,
    )
  }
  assert.match(portal, /import \{ copyRecord \} from '@\/utils\/plainRecord'/)
})

test('Portal.vue：级联与提交路径确实走了 copyRecord', () => {
  // 这几处正是现场出现「整表被清空」的位置，必须逐一钉住。
  const required = [
    /clearSmtCascadeDescendants[\s\S]{0,600}?copyRecord\(filterValues\.value\)/,
    /clearRealCascadeDescendants[\s\S]{0,400}?copyRecord\(filterValues\.value\)/,
    /pruneInvalidSmtCascadeSelections[\s\S]{0,900}?copyRecord\(filterValues\.value\)/,
  ]
  for (const pattern of required) {
    assert.ok(pattern.test(portal), `Portal.vue 缺少 copyRecord 接线：${pattern}`)
  }
})

test('FilterPanel：确认时发给 Portal 的值必须是普通对象', () => {
  const panelCode = stripComments(filterPanel)
  assert.ok(
    !/\{\s*\.\.\.props\.filterValues/.test(panelCode),
    'FilterPanel.vue 的 emit(confirm) 仍在展开 props.filterValues',
  )
  assert.match(panelCode, /emit\('confirm', props\.selectedFields, copyRecord\(props\.filterValues\)\)/)
})

test('filterPanelBehavior：父级变更不得展开响应式入参', () => {
  const behaviorCode = stripComments(filterPanelBehavior)
  assert.ok(
    !/\{\s*\.\.\.input\.values/.test(behaviorCode),
    'filterPanelBehavior.ts 仍在展开 input.values',
  )
  assert.match(behaviorCode, /copyRecord\(input\.values\)/)
})

test('人员资质/零缺陷：路由解析与页面编辑不得直接展开调用方筛选记录', () => {
  for (const [path, parameters] of [
    ['src/api/kbn07StaffQualificationPortal.ts', ['query', 'values']],
    ['src/api/kbn06ZeroDefectPortalFilters.ts', ['query', 'values', 'route']],
    ['src/utils/zeroDefectFamilySwitch.ts', ['values', 'sourceQuery']],
    ['src/api/dashboardQuery.ts', ['previewQuery', 'routeQuery']],
    ['src/config/portalEntries.ts', ['query']],
  ] as const) {
    const source = stripComments(read(path))
    for (const parameter of parameters) {
      assert.doesNotMatch(source, new RegExp(`\\.\\.\\.${parameter}\\b`), `${path}: ${parameter} may be a Vue Proxy; copyRecord first`)
    }
  }
})

test('贴片头/吸嘴：级联函数不得直接展开 Portal 传入的响应式筛选对象', () => {
  const mappingCode = stripComments(pasteHeadMapping)
  assert.doesNotMatch(mappingCode, /\.\.\.query\b/, 'query 来自 filterValues.value，必须先 copyRecord')
  assert.match(mappingCode, /copyRecord\(query\)/)
})

test('贴片头/吸嘴：响应式筛选连续选择保留基地/账套，只清空下游制造部', () => {
  for (const dashboardType of ['贴片头看板', '吸嘴看板']) {
    for (const accountSet of SMT_PASTE_HEAD_ACCOUNT_SETS) {
      let values = reactive<Record<string, string>>({ base: '', department: '', workshop: '', dashboardType })
      values = reactive(applyPasteHeadFilterChange(values, 'base', accountSet.base))
      values = reactive(applyPasteHeadFilterChange(values, 'department', accountSet.label))
      assert.equal(values.base, accountSet.base)
      assert.equal(values.department, accountSet.label)
      values = reactive(applyPasteHeadFilterChange(values, 'workshop', '制造一部'))
      assert.deepEqual(copyRecord(values), {
        base: accountSet.base, department: accountSet.label, workshop: '制造一部', dashboardType,
      })
      const before = copyRecord(values)
      const changedAccount = applyPasteHeadFilterChange(values, 'department', accountSet.code)
      assert.equal(changedAccount.base, accountSet.base)
      assert.equal(changedAccount.department, accountSet.code)
      assert.equal(changedAccount.workshop, '')
      assert.deepEqual(copyRecord(values), before, '不改写输入对象')
      const changedBase = applyPasteHeadFilterChange(values, 'base', accountSet.base === '惠州' ? '南昌' : '惠州')
      assert.equal(changedBase.department, '')
      assert.equal(changedBase.workshop, '')
      assert.equal(changedBase.dashboardType, dashboardType)
    }
  }
})

test('Feeder：实际快照 watch 保留响应式行的五个文字字段、0 和负数，空数字补 0', () => {
  checkFeederSnapshotRows(feederDashboard)
})

test('Feeder：行枚举失效时，预警和超期明细仍完整读取字段', () => {
  checkFeederSnapshotRows(feederDashboard, true)
})

test('Feeder：任一列表恢复对象展开时，同一故障模拟必须失败', () => {
  const fields = /feederCode: item\.feederCode,\s*area: item\.area,\s*station: item\.station,\s*maintenanceTime: item\.maintenanceTime,\s*maintainer: item\.maintainer,/g
  const matches = [...feederDashboard.matchAll(fields)]
  assert.equal(matches.length, 2, '预警和超期必须分别显式读取文字字段')
  for (const match of matches) {
    const mutant = feederDashboard.slice(0, match.index) + '...item,'
      + feederDashboard.slice(match.index! + match[0].length)
    assert.throws(() => checkFeederSnapshotRows(mutant, true), assert.AssertionError)
  }
})

const failed = results.filter((item) => !item.ok)
if (failed.length > 0) {
  console.error('No-reactive-spread validation failed:')
  failed.forEach((item) => console.error(`  ✗ ${item.name}: ${item.message}`))
  process.exit(1)
}

console.log(`No-reactive-spread validation passed (${results.length} checks)`)
