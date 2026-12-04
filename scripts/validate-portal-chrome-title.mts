/**
 * 契约测试：Portal chrome 标题口径
 *   #1 侧栏 `.dashboard-name` ｜ #2 筛选面板 `.panel-dashboard-name` ｜ #3 顶部 `h2.dashboard-title`
 *
 * 用户裁定（2026-09-27 在制工单-HMI 起、2026-09-28 扩到通用线体看板）：
 *   **#2 / #3 固定为入口名（= #1），不随筛选条件变化；只有看板内部标题（#4）随制程段变化。**
 *
 * 本文件覆盖三件事，全部是纯函数 / 静态表级断言（不需要浏览器与后端）：
 *   A. 固定 chrome 标题表的**内容**（通用 = 线体看板-通用、WIP = 线体看板-WIP）；
 *   B. **零回归**：4 个共享「线体族路径键」的入口之外，其余全部入口解析结果为 null，
 *      即沿用 `dashboardTitleMap` 的旧行为（逐个 code 断言，不靠正则）；
 *   C. **接线**：`Portal.vue` 里 #1（侧栏覆盖表）与 #2/#3 是同一个常量来源，
 *      且线体族不再按制程段取标题。
 *
 * 运行：`npm run test:portal-chrome-title`
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  PORTAL_FIXED_CHROME_TITLES,
  resolveFixedPortalChromeTitle,
} from '../src/config/portalChromeTitle.ts'
import { dashboardTitleMap } from '../src/config/dashboardComponents.ts'
import { dashboardMap } from '../src/config/dashboards/index.ts'
import { PROCESS_SECTION_TITLE_MAP } from '../src/config/smtLayoutProfiles.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const portalViewSource = readFileSync(
  fileURLToPath(new URL('../src/views/Portal.vue', import.meta.url)),
  'utf8',
)

/** 线体族确认后会被 `previewSelectedDashboard()` 换成这些**路径键**（一个入口 → 七个视图）。 */
const LINE_FAMILY_PATH_KEYS = ['smt-patch', 'board-test', 'pre-assembly', 'assembly', 'assembly-repair', 'final-test', 'packaging']

test('A1 固定表内容：通用线体 = 线体看板-通用（与侧栏 R35① 同值）', () => {
  assert.equal(PORTAL_FIXED_CHROME_TITLES.smt_production_achievement, '线体看板-通用')
  assert.equal(resolveFixedPortalChromeTitle('smt_production_achievement'), '线体看板-通用')
})

test('A2 固定表内容：WIP 线体 = 线体看板-WIP（同族同结论；入口 portalVisible=false）', () => {
  assert.equal(PORTAL_FIXED_CHROME_TITLES.line_body_wip, '线体看板-WIP')
  assert.equal(resolveFixedPortalChromeTitle('line_body_wip'), '线体看板-WIP')
  assert.equal(dashboardMap.line_body_wip?.portalVisible, false, 'WIP 入口不应在侧栏展示')
})

test('A3 固定名不得等于任何按制程段的看板内标题，否则「固定」就没有意义', () => {
  const sectionTitles = new Set(Object.values(PROCESS_SECTION_TITLE_MAP))
  for (const title of Object.values(PORTAL_FIXED_CHROME_TITLES)) {
    assert.ok(!sectionTitles.has(title), `固定标题「${title}」与某个制程段标题重名`)
  }
})

test('B1 未命中固定表的入参一律返回 null（调用方按旧逻辑回落）', () => {
  assert.equal(resolveFixedPortalChromeTitle(undefined), null)
  assert.equal(resolveFixedPortalChromeTitle(null), null)
  assert.equal(resolveFixedPortalChromeTitle(''), null)
  assert.equal(resolveFixedPortalChromeTitle('assembly_work_order'), null)
  assert.equal(resolveFixedPortalChromeTitle('hmi_line_dashboard'), null)
  assert.equal(resolveFixedPortalChromeTitle('line_body'), null)
  // 路径键不是入口 code，永远不该命中固定表。
  for (const key of LINE_FAMILY_PATH_KEYS) {
    assert.equal(resolveFixedPortalChromeTitle(key), null, `路径键 ${key} 不应命中固定表`)
  }
})

test('B2 零回归：除通用/WIP 外，所有入口都不走固定表（= 仍取 dashboardTitleMap）', () => {
  const fixedCodes = new Set(Object.keys(PORTAL_FIXED_CHROME_TITLES))
  const allCodes = Object.keys(dashboardMap)
  assert.ok(allCodes.length >= 20, `入口数异常偏少：${allCodes.length}`)
  const unexpected = allCodes.filter(
    (code) => resolveFixedPortalChromeTitle(code) !== null && !fixedCodes.has(code),
  )
  assert.deepEqual(unexpected, [], `多出来的固定入口：${unexpected.join('、')}`)
  // 明确点名这些已过审 / 已确认的入口，防止将来误扩固定表。
  for (const code of [
    'assembly_work_order',
    'hmi_line_dashboard',
    'line_body',
    'central_control',
    'packaging_production',
    'stencil_status',
    'smt_material_deduction',
    'zero_defect',
  ]) {
    assert.equal(resolveFixedPortalChromeTitle(code), null, `${code} 不应被固定`)
  }
})

test('B3 HMI 线体看板：入口名 = 配置名 = dashboardTitleMap[/line-body]，本来就同源', () => {
  assert.equal(dashboardMap.hmi_line_dashboard?.name, '线体看板-HMI')
  assert.equal(dashboardTitleMap['line-body'], '线体看板-HMI')
})

test('C1 接线：#1 侧栏覆盖表直接展开固定表（同一来源，构造上不可能分叉）', () => {
  const block = portalViewSource.match(/const portalDashboardNameOverrides[\s\S]*?\n\}/)
  assert.ok(block, 'Portal.vue 应存在 portalDashboardNameOverrides 表')
  assert.match(block[0], /\.\.\.PORTAL_FIXED_CHROME_TITLES/, '侧栏覆盖表应展开固定 chrome 标题表')
  assert.doesNotMatch(block[0], /smt_production_achievement:\s*'/, '不得再手写一份通用线体入口名')
})

test('C2 接线：#3 顶部标题按「入口」查固定表，未命中才回落 dashboardTitleMap', () => {
  assert.match(portalViewSource, /import \{ PORTAL_FIXED_CHROME_TITLES, resolveFixedPortalChromeTitle \}/)
  const block = portalViewSource.match(/const currentDashboardTitle = computed\(\(\) => \{[\s\S]*?\n\}\)/)
  assert.ok(block, 'currentDashboardTitle 应为多行 computed')
  assert.match(block[0], /resolveFixedPortalChromeTitle\(currentDashboardPortalCode\.value\)/)
  assert.match(block[0], /dashboardTitleMap\[currentDashboardCode\.value \|\| ''\]/)
})

test('C3 接线：#2 面板标题线体族取固定名，且不再读制程段', () => {
  const block = portalViewSource.match(/function resolvePanelDashboardName\(base: Dashboard\): string \{[\s\S]*?\n\}/)
  assert.ok(block, 'resolvePanelDashboardName 应存在')
  assert.match(block[0], /const fixed = resolveFixedPortalChromeTitle\(base\.code\)/)
  assert.match(block[0], /if \(fixed\) return fixed/)
  // 旧实现：`resolveDashboardRoute(processSection).replace('/', '')` → 跟随制程段，必须已删除。
  assert.doesNotMatch(block[0], /processSection/, '#2 不应再依赖制程段')
  // 也不得依赖任何筛选字段（账套/基地/车间/线体…）：固定就是固定，换账套换线体都不该变。
  assert.doesNotMatch(block[0], /filterValues/, '#2 不应再依赖任何筛选字段')
  assert.doesNotMatch(portalViewSource, /resolvePanelDashboardName\(base, \(filterValues\.value\.processSection/)
})

test('C4 接线：入口 code 在预览选中 / 零缺陷家族切换 / 关闭预览时记录', () => {
  const writes = portalViewSource.match(/currentDashboardPortalCode\.value = /g) ?? []
  assert.ok(writes.length >= 3, `入口 code 写入点偏少：${writes.length}`)
  assert.match(portalViewSource, /currentDashboardPortalCode\.value = selectedDashboard\.value\.code/)
  assert.match(portalViewSource, /currentDashboardPortalCode\.value = targetDashboard\.code/)
  assert.match(portalViewSource, /currentDashboardPortalCode\.value = null/)
})

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} portal chrome title test(s) failed`)
}
