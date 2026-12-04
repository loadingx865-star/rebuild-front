/**
 * 门禁：筛选级联「**只允许清下游**，不允许把用户已经选好的上级清掉或改掉」。
 *
 * ── 这条不变量防的是什么 ─────────────────────────────────────────────────
 *
 * 现场实测报告（`mioc-portal-tv-adaptation-report.md` §4.2）里的头号阻断问题：
 * 在 Chromium 70/73 的机顶盒上，**选完第 N 行会把上面几行清回占位文本**，
 * 「确认」按钮永远灰着，而界面不报任何错。同一份 legacy 包在 Chrome 153 上不复现。
 *
 * 代码侧的形状是这样的：`sanitizeZeroDefectFilterValues` /
 * `syncPersonnelQualificationFilterValues` / `syncKeyPersonnelAttendanceFilterValues`
 * 的语义是「拿**当下**的候选集校验每个已选值，对不上就清空 / 改写」，
 * 而候选集（Oracle 级联选项、路由目录）是**异步**来的 ——
 * 点击那一瞬间拿到的可能还是**上一级**算出来的候选。
 * 当时序不利（慢设备更容易），用户刚点中的上级就不在“当下的候选集”里，
 * 于是被静默清空或**悄悄换成另一个值**。
 *
 * 修法不是取消校验，而是加一条白名单：`preserveKeys`。
 * Portal 在**用户主动改值**的路径上传入「changedKey + 它在级联链上的全部祖先」。
 *
 * 本文件把这些性质钉成断言 —— 尤其是「白名单只保护非空值」「下游仍然会被清」
 * 这两条边界，因为它们决定改动会不会留下与新上级不匹配的下级值。
 *
 * 用法：`npm run test:cascade-preserve`
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  sanitizeZeroDefectFilterValues,
  syncZeroDefectFilterValues,
} from '../src/api/kbn06ZeroDefectPortalFilters.ts'
import { syncPersonnelQualificationFilterValues } from '../src/api/kbn07StaffQualificationPortal.ts'
import {
  cascadeKeyPersonnelAttendanceFilterOptions,
  syncKeyPersonnelAttendanceFilterValues,
} from '../src/api/kbn08KeyPersonnelAttendancePortal.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

/** 与源码 e2e 断言用：把换行/缩进压平，避免断言被格式调整打碎。 */
const portal = readFileSync(
  fileURLToPath(new URL('../src/views/Portal.vue', import.meta.url)),
  'utf8',
)
const portalFlat = portal.replace(/\s+/g, ' ')

/** 目录里没有「惠州」的零缺陷路由：用来复现「候选集过期 ⇒ 上级被清」。 */
const ZERO_DEFECT_NC_ONLY_ROUTES = [
  {
    routeId: 'KBN06_NC_DAY',
    factoryCode: 'LCT_MESNC',
    bigsscode: '制造三部',
    segcode: 'NCPK',
    sscode: 'NA3P11',
    shiftCode: 'DAY',
  },
]

test('基线：不传 preserveKeys 时保持旧语义（不在候选集里的值仍被清空）', () => {
  const sanitized = sanitizeZeroDefectFilterValues(ZERO_DEFECT_NC_ONLY_ROUTES, {
    base: '惠州',
    department: '惠州制造一部',
    workshop: '惠州制造一部',
    process: 'FA7',
    line: '32KF01',
    taktMinutes: '',
  })
  assert.equal(sanitized.base, '')
  assert.equal(sanitized.department, '')
  assert.equal(sanitized.workshop, '')
})

test('preserveKeys 保护用户已经选好的非空值', () => {
  const sanitized = sanitizeZeroDefectFilterValues(
    ZERO_DEFECT_NC_ONLY_ROUTES,
    { base: '惠州', department: '惠州制造一部', workshop: '惠州制造一部', taktMinutes: '' },
    {},
    ['base', 'department', 'workshop'],
  )
  assert.equal(sanitized.base, '惠州')
  assert.equal(sanitized.department, '惠州制造一部')
  assert.equal(sanitized.workshop, '惠州制造一部')
})

test('preserveKeys 只保护给定的键：白名单之外的上级仍按旧语义处理', () => {
  const sanitized = sanitizeZeroDefectFilterValues(
    ZERO_DEFECT_NC_ONLY_ROUTES,
    { base: '惠州', department: '惠州制造一部', taktMinutes: '' },
    {},
    ['base'],
  )
  assert.equal(sanitized.base, '惠州', 'base 在白名单里，必须保留')
  assert.equal(sanitized.department, '', 'department 不在白名单里，仍应被清')
})

test('preserveKeys 不会阻止清下游：下游对不上候选集时照样清空', () => {
  // 模拟「改了基/账套，下游还是旧值」的形态。
  const sanitized = syncZeroDefectFilterValues(
    ZERO_DEFECT_NC_ONLY_ROUTES,
    {
      base: '惠州',
      department: '惠州制造一部',
      workshop: '不存在的制造部',
      process: '不存在的车间',
      line: '不存在的线体',
      taktMinutes: '',
    },
    { preserveKeys: ['base', 'department'] },
  )
  assert.equal(sanitized.base, '惠州')
  assert.equal(sanitized.department, '惠州制造一部')
  assert.equal(sanitized.workshop, '')
  assert.equal(sanitized.process, '')
  assert.equal(sanitized.line, '')
})

test('preserveKeys 的语义边界：只保护非空值，不阻止填空值（autoFill 仍生效）', () => {
  const synced = syncZeroDefectFilterValues(
    ZERO_DEFECT_NC_ONLY_ROUTES,
    { base: '', department: '', taktMinutes: '' },
    { autoFill: true, preserveKeys: ['base', 'department'] },
  )
  assert.equal(synced.base, '南昌', '空值应当仍被自动填充')
  assert.ok(synced.department.length > 0, '空值应当仍被自动填充')
})

test('人员资质（KBN-07）：preserveKeys 透传到 KBN-06 的校验', () => {
  const kept = syncPersonnelQualificationFilterValues(
    ZERO_DEFECT_NC_ONLY_ROUTES,
    { base: '惠州', department: '惠州制造一部', processSection: 'FA7' },
    {},
    ['base', 'department'],
  )
  assert.equal(kept.base, '惠州')
  assert.equal(kept.department, '惠州制造一部')

  const dropped = syncPersonnelQualificationFilterValues(
    ZERO_DEFECT_NC_ONLY_ROUTES,
    { base: '惠州', department: '惠州制造一部', processSection: 'FA7' },
    {},
    [],
  )
  assert.equal(dropped.base, '')
  assert.equal(dropped.department, '')
})

test('线体人员出勤（KBN-08）：不保护时账套会被**悄悄改写成目录里的另一个值**', () => {
  const routes = [
    { routeId: 'KBN08_HZ_DAY', factoryCode: 'LCT_MES01', bigsscode: '制造一部' },
    { routeId: 'KBN08_NC_DAY', factoryCode: 'LCT_MESNC', bigsscode: '制造三部' },
  ]
  const accountSetOptions = cascadeKeyPersonnelAttendanceFilterOptions(routes, { base: '惠州' }).accountSet || []
  assert.ok(accountSetOptions.length > 0, '测试前置：惠州必须在目录里有账套候选')

  // 用户手上有「二期」这个账套，而目录里给的是「二期4楼」——两者不是同一个值。
  const userAccountSet = '惠州-制造-制造一部【二期】'
  assert.ok(!accountSetOptions.includes(userAccountSet), '测试前置：用户值必须不在候选里')

  const unprotected = syncKeyPersonnelAttendanceFilterValues(routes, {
    base: '惠州',
    accountSet: userAccountSet,
    department: '制造一部',
  })
  assert.notEqual(
    unprotected.accountSet,
    userAccountSet,
    '不保护时会被 pickFirstOption 改写成候选首项 —— 这就是现场「用户没动它，它自己变了」的形状',
  )

  const protectedValues = syncKeyPersonnelAttendanceFilterValues(
    routes,
    { base: '惠州', accountSet: userAccountSet, department: '制造一部' },
    ['base', 'accountSet'],
  )
  assert.equal(protectedValues.base, '惠州')
  assert.equal(protectedValues.accountSet, userAccountSet)
  assert.equal(protectedValues.department, '制造一部')
})

test('线体人员出勤（KBN-08）：基地不在候选里时不会被换成别的基地', () => {
  const routes = [{ routeId: 'KBN08_NC_DAY', factoryCode: 'LCT_MESNC', bigsscode: '制造三部' }]

  const unprotected = syncKeyPersonnelAttendanceFilterValues(routes, { base: '惠州', accountSet: '甲' })
  assert.equal(unprotected.base, '南昌', '不保护时回退到候选首项')

  const protectedValues = syncKeyPersonnelAttendanceFilterValues(
    routes,
    { base: '惠州', accountSet: '甲' },
    ['base', 'accountSet'],
  )
  assert.equal(protectedValues.base, '惠州')
  assert.equal(protectedValues.accountSet, '甲')
})

test('Portal.vue 接线：级联链上「changedKey + 全部祖先」的计算方式', () => {
  assert.ok(
    /function cascadeKeysUpToChangedKey\(dashboardCode: string, changedKey: string\)/.test(portalFlat),
    '缺少 cascadeKeysUpToChangedKey 的定义',
  )
  // 语义必须是「取到 changedKey 自己为止」，不能取到下游。
  assert.ok(/return chain\.slice\(0, index \+ 1\)/.test(portalFlat), '切片必须取到 changedKey 自己')
  assert.ok(
    /if \(!chain \|\| index < 0\) return \[changedKey\]/.test(portalFlat),
    '链上找不到该键时的兜底必须是「只保护它自己」',
  )
})

test('Portal.vue 接线：两个「用户主动改值」的路径都传了白名单', () => {
  // 零缺陷家族（零缺陷 / 人员资质）
  assert.ok(
    /sanitizeZeroDefectFilterValues\(routes, nextValues, getZeroDefectOracleCascadeOptions\(\), preserveKeys\)/.test(
      portalFlat,
    ),
    '零缺陷改值路径未传白名单',
  )
  assert.ok(
    /syncPersonnelQualificationFilterValues\(routes, nextValues, getZeroDefectOracleCascadeOptions\(\), preserveKeys\)/.test(
      portalFlat,
    ),
    '人员资质改值路径未传白名单',
  )
  // 线体人员出勤的快照级联（在 click 路径里被 await 的那条）
  assert.ok(
    /syncKeyPersonnelAttendanceFilterValues\( routes, values, cascadeKeysUpToChangedKey\(dashboardCode, changedKey\), \)/.test(
      portalFlat,
    ),
    '出勤快照级联未传白名单',
  )
})

test('Portal.vue 接线：「确认 / 打开目录」等非改值路径保持严格校验（不传白名单）', () => {
  // 这两处刻意仍是旧行为：进入看板时按目录收敛历史值、点「确认」时严格校验并给弹窗。
  assert.ok(
    /filterValues\.value = sanitizeZeroDefectFilterValues\(routes, filterValues\.value, getZeroDefectOracleCascadeOptions\(\)\)/.test(
      portalFlat,
    ),
    '打开零缺陷看板的那条应当保持严格校验',
  )
  assert.ok(
    /\.\.\.syncKeyPersonnelAttendanceFilterValues\(routes, filterValues\.value\)/.test(portalFlat),
    '打开出勤看板/点确认的路径应当保持严格校验',
  )
  assert.ok(
    !/\.\.\.syncKeyPersonnelAttendanceFilterValues\(routes, filterValues\.value, /.test(portalFlat),
    '非改值路径不应传入白名单',
  )
})

const failed = results.filter((item) => !item.ok)
if (failed.length > 0) {
  console.error('Cascade preserve-keys validation failed:')
  failed.forEach((item) => console.error(`  ✗ ${item.name}: ${item.message}`))
  process.exit(1)
}

console.log(`Cascade preserve-keys validation passed (${results.length} checks)`)
