import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import {
  mapStaffQualificationLineStaffs,
  createEmptyPersonnelQualificationViewModel,
} from '../src/api/kbn07StaffQualificationMapping.ts'
import { resolvePersonnelQualificationRouteId, cascadePersonnelQualificationFilterOptions } from '../src/api/kbn07StaffQualificationPortal.ts'

const dashboard = readFileSync(
  fileURLToPath(new URL('../src/views/dashboard/PersonnelQualificationDashboard.vue', import.meta.url)),
  'utf8',
)

// Run the card's production color rule against the 15-day boundary.
const dashboardScript = dashboard.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
const dashboardAst = ts.createSourceFile('dashboard.ts', dashboardScript, ts.ScriptTarget.Latest, true)
const cardColorDeclarations = ['isInternDetailPerson', 'getDetailCardClass'].map(name => {
  const node = dashboardAst.statements.find(statement => ts.isVariableStatement(statement)
    && statement.declarationList.declarations.some(declaration => declaration.name.getText(dashboardAst) === name))
  assert.ok(node, `Missing card color rule: ${name}`)
  return node.getText(dashboardAst)
}).join('\n')
const cardClass = runInNewContext(ts.transpileModule(`${cardColorDeclarations}\ngetDetailCardClass`, {
  compilerOptions: { target: ts.ScriptTarget.ES2020 },
}).outputText) as (person: { tone: string; days: number }) => string
for (const days of [0, 6, 15]) {
  assert.equal(cardClass({ tone: 'intern', days }), 'detail-card--intern')
}
for (const days of [16, 29, 95]) {
  assert.equal(cardClass({ tone: 'intern', days }), 'detail-card--intern detail-card--intern-overdue')
}
assert.equal(cardClass({ tone: 'qualified', days: 187 }), 'detail-card--qualified')
assert.equal(cardClass({ tone: 'abnormal', days: 6 }), 'detail-card--abnormal')

const mapping = readFileSync(
  fileURLToPath(new URL('../src/api/kbn07StaffQualificationMapping.ts', import.meta.url)),
  'utf8',
)

const filters = readFileSync(
  fileURLToPath(new URL('../src/api/dashboardFilters.ts', import.meta.url)),
  'utf8',
)

assert.equal(
  resolvePersonnelQualificationRouteId(
    [
      { routeId: 'KBN07_DAY', factoryCode: 'LCT_MESNC', sscode: 'NA3F12', shiftCode: 'DAY' },
    ],
    { base: '南昌', line: 'NA3F12' },
  ),
  'KBN07_DAY',
)

const cascadeOptions = cascadePersonnelQualificationFilterOptions(
  [
    {
      routeId: 'KBN07_DAY',
      factoryCode: 'LCT_MESNC',
      bigsscode: '制造三部',
      segcode: 'NCPK',
      sscode: 'NA3F12',
      shiftCode: 'DAY',
    },
  ],
  { base: '南昌', workshop: '制造三部' },
)
assert.deepEqual(cascadeOptions.process, ['NCPK'])
assert.deepEqual(cascadeOptions.line, ['NA3F12'])

const snapshotWorkshopCascade = cascadePersonnelQualificationFilterOptions(
  [
    {
      routeId: 'KBN07_DAY',
      factoryCode: 'LCT_MESNC',
      bigsscode: '制造三部',
      segcode: 'NCPK',
      sscode: 'NA3P11',
      shiftCode: 'DAY',
    },
    {
      routeId: 'KBN07_NCPK10',
      factoryCode: 'LCT_MESNC',
      bigsscode: '制造三部',
      segcode: 'NCPK',
      sscode: 'NA3P10',
      shiftCode: 'DAY',
    },
  ],
  { base: '南昌', department: '南昌组包', workshop: '南昌包装车间' },
)
assert.deepEqual(snapshotWorkshopCascade.process, ['NCPK'])
assert.ok(snapshotWorkshopCascade.line?.includes('NA3P11'))
assert.ok(snapshotWorkshopCascade.line?.includes('NA3P10'))

const mapped = mapStaffQualificationLineStaffs(
  {
    scope: { sscode: 'NA3F12' },
    personnel: [
      {
        userCode: 'U001',
        displayName: 'Alice',
        keyPosition: '关键岗位',
        internshipStatus: '1',
        certificates: [
          {
            certificateName: '南昌三部【关键岗位】测试岗位上岗证',
            validFrom: '2026-01-01',
            validUntil: '2027-01-01',
            status: 'VALID',
          },
        ],
      },
      {
        userCode: 'U002',
        displayName: 'Bob',
        keyPosition: '操作员',
        internshipStatus: '0',
        certificates: [],
      },
    ],
    sourceUpdatedAt: '2026-08-13T00:00:00Z',
  },
  {
    generatedAt: '2026-09-11T03:16:24Z',
    sourceUpdatedAt: '2026-08-13T00:00:00Z',
  },
)

assert.equal(mapped.lineCode, 'NA3F12')
assert.equal(mapped.generatedAt, '2026-09-11T03:16:24Z')
assert.equal(mapped.sourceUpdatedAt, '2026-08-13T00:00:00Z')
assert.equal(mapped.personnelDetails.length, 2)
assert.equal(mapped.lineAttendance.actual, 2)
assert.equal(mapped.keyPositionAttendance.actual, 1)
assert.equal(mapped.normalPositionAttendance.actual, 1)
assert.equal(mapped.internList.length, 1)
assert.equal(mapped.personnelDetails[0]?.photoUrl, '/v1/personnel-photos/U001.jpg')
assert.equal(mapped.personnelDetails[1]?.photoUrl, '/v1/personnel-photos/U002.jpg')
assert.equal(createEmptyPersonnelQualificationViewModel().personnelList.length, 4)
assert.equal(createEmptyPersonnelQualificationViewModel().warningLines.length, 0)

const photoMapped = mapStaffQualificationLineStaffs({
  scope: { sscode: 'L1' },
  personnel: [],
  leadership: [{ role: 'PE', userCode: 'L001', displayName: 'Leader' }],
  nonInternKeyPersonnel: [{
    userCode: 'Q001', displayName: 'Qualified', keyPosition: 'PE', workDays: 2,
    certificateName: '南昌三部【关键岗位】测试岗位上岗证',
    effectiveDate: '2026-01-01 08:00:00', expiryDate: '2027-01-01 23:59:59',
  }],
  internKeyPersonnel: [{ employeeId: 'I001', displayName: 'Intern', keyPosition: 'ME', workDays: 3 }],
  multiPositionPersonnel: [{ userCode: 'M001', displayName: 'Multi', keyPosition: 'PE', effectiveDate: '2026-01-01' }],
})
assert.equal(photoMapped.personnelList[0]?.photoUrl, '/v1/personnel-photos/L001.jpg')
assert.equal(photoMapped.personnelDetails[0]?.photoUrl, '/v1/personnel-photos/Q001.jpg')
assert.equal(photoMapped.personnelDetails[0]?.certificateName, '南昌三部【关键岗位】测试岗位上岗证')
assert.equal(photoMapped.personnelDetails[0]?.effectiveDate, '2026-01-01 08:00:00')
assert.equal(photoMapped.personnelDetails[0]?.expiryDate, '2027-01-01 23:59:59')
assert.equal(photoMapped.personnelDetails[1]?.photoUrl, '/v1/personnel-photos/I001.jpg')
assert.equal(photoMapped.multiPositionDetails?.[0]?.photoUrl, '/v1/personnel-photos/M001.jpg')

assert.match(dashboard, /fetchPersonnelQualificationSnapshot/)
assert.match(dashboard, /personnelQualification/)
assert.match(dashboard, /PersonnelPhotoImage/)
assert.match(dashboard, /fallback-src/)
assert.match(mapping, /personnelPhotoUrl/)
assert.doesNotMatch(mapping, /ftp/i)
assert.doesNotMatch(dashboard, /ftp/i)
assert.match(dashboard, /getSourceUpdatedAt:\s*\(data\)\s*=>\s*data\.generatedAt/)
assert.match(dashboard, /applyDashboardSourceUpdatedAt\(dataLoadedAt, data\.generatedAt\)/)
assert.doesNotMatch(dashboard, /dataLoadedAt, data\.sourceUpdatedAt/)
assert.doesNotMatch(dashboard, /globalWSManager/)
/**
 * 结构与几何必须对齐原型（蓝图工程 1652×840 设计画布）：
 *  · 「关键人员信息详情」是**单区卡片带**（11 列），不是两个带标题的分区；
 *  · 认证员工在前、实习员工在后，靠色带区分（原型内实现）；
 *  · 「多岗位人员信息明细」卡片内**无头像**（原型没有）；
 *  · 主区三行按 1440/840 = 1.7143 换算为 411px / 257px（历史实现直接用了 240/150，导致留白）。
 */
/**
 * 去掉注释后再断言，避免「注释里提到某个类名」把 doesNotMatch 意外撞穿／撞破。
 */
const dashboardCode = dashboard.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '')

assert.match(dashboardCode, /class="detail-cards"/)
assert.match(dashboardCode, /orderedPersonnelDetails/)
assert.doesNotMatch(dashboardCode, /detail-personnel-group/, '原型是单区卡片带，不应再有分组标题结构')
assert.doesNotMatch(dashboardCode, /class="detail-matrix-photo"/, '原型的多岗位卡片没有头像')
assert.doesNotMatch(dashboardCode, /\.detail-matrix-photo\s*\{/, '原型的多岗位卡片没有头像样式')
assert.match(dashboard, /grid-template-rows:\s*411px 257px minmax\(0, 1fr\)/)
assert.match(dashboard, /grid-template-columns:\s*repeat\(11, minmax\(0, 1fr\)\)/)
assert.match(dashboard, /GAUGE_VISUAL_SCALE = 1440 \/ 840/)
assert.match(dashboard, /visual-preset="default"/)
assert.doesNotMatch(dashboard, /visual-preset="business-dark"/, '表盘必须走 default 预设，否则放大后的字号会被主题覆盖')
assert.ok(
  dashboard.indexOf('...qualifiedPersonnelDetails.value') < dashboard.indexOf('...internPersonnelDetails.value'),
  '认证员工必须排在实习员工之前',
)
// 原型换算后的字号（设计值 × 1.7143）：模块标题 14→24、人员姓名 18→31、表盘刻度 9→15
assert.match(dashboard, /font-size:\s*24px/)
assert.match(dashboard, /GAUGE_METRIC_KEYS/)
assert.match(filters, /PERSONNEL_QUALIFICATION_BACKEND_CODE/)
assert.match(filters, /personnel_qualification:\s*PERSONNEL_QUALIFICATION_BACKEND_CODE/)
assert.match(filters, /resolvePersonnelQualificationRouteId/)
assert.match(filters, /cascadePersonnelQualificationFilterOptions/)
assert.match(filters, /getWorkOrderWipRouteId/)

console.log('KBN-07 personnel qualification validation passed')

// Explicit SQL sections must survive empty results and duplicate roles/names.
const reference = mapStaffQualificationLineStaffs({
  scope: { sscode: 'L1' }, personnel: [{ displayName: 'Old', internDays: 9, keyPosition: 'Old' }],
  leadership: [{ role: 'PE', displayName: 'A' }, { role: 'PE', displayName: 'B' }],
  attendanceSummary: { lineRequired: null, lineActual: 3, keyPositionRequired: 5,
    keyPositionActual: 9, normalPositionRequired: -2, normalPositionActual: 4 },
  warnings: ['资格提醒'], newEmployees: ['新增岗位：A,A'], replacedEmployees: ['被替换：B'],
  nonInternKeyPersonnel: [], internKeyPersonnel: [],
  multiPositionPersonnel: [{ userCode: 'U1', displayName: 'A', keyPosition: 'P1', effectiveDate: '2026-01-01 01:02:03' }],
})
assert.deepEqual(reference.personnelList.map(row => row.name), ['A','B'])
assert.deepEqual(reference.warningLines, ['资格提醒','新增岗位：A,A','被替换：B'])
assert.deepEqual(reference.personnelDetails, [])
assert.deepEqual(reference.internList, [])
assert.equal(reference.multiPositionDetails?.[0]?.effectiveDate, '2026-01-01 01:02:03')
assert.equal(reference.lineAttendance.rate, null)
assert.equal(reference.keyPositionAttendance.rate, 180)
assert.equal(reference.normalPositionAttendance.required, -2)
console.log('KBN-07 SQL section and NULL regression passed')
