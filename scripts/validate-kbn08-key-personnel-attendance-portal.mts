import assert from 'node:assert/strict'

import { readFileSync } from 'node:fs'

import { fileURLToPath } from 'node:url'

import {
  cascadeKeyPersonnelAttendanceFilterOptions,
  filterKeyPersonnelAttendanceOracleDepartments,
  KBN08_NANCHANG_ACCOUNT_SET_ORDER,
  KBN08_REGISTERED_ROUTES,
  listKeyPersonnelAttendanceRoutableDepartments,
  mergeKeyPersonnelAttendanceOracleCascade,
  resolveKeyPersonnelAttendanceFactoryCodeFromLabel,
  resolveKeyPersonnelAttendanceRouteId,
  toKeyPersonnelAttendanceWorkOrderQuery,
} from '../src/api/kbn08KeyPersonnelAttendancePortal.ts'
import { normalizeKeyPersonnelAttendanceRate } from '../src/api/keyPersonnelAttendanceRate.ts'

const filters = readFileSync(
  fileURLToPath(new URL('../src/api/dashboardFilters.ts', import.meta.url)),
  'utf8',
)

const dashboard = readFileSync(
  fileURLToPath(new URL('../src/views/dashboard/KeyPersonnelAttendanceDashboard.vue', import.meta.url)),
  'utf8',
)

const portal = readFileSync(
  fileURLToPath(new URL('../src/views/Portal.vue', import.meta.url)),
  'utf8',
)

const ncOptions = cascadeKeyPersonnelAttendanceFilterOptions(KBN08_REGISTERED_ROUTES, { base: '南昌' })

assert.deepEqual(ncOptions.accountSet, [...KBN08_NANCHANG_ACCOUNT_SET_ORDER])
assert.equal(!ncOptions.accountSet?.includes('南昌-制造-组包库'), true)

assert.equal(resolveKeyPersonnelAttendanceFactoryCodeFromLabel('南昌-制造-华为库'), 'LCT_MESNCHW')
assert.equal(resolveKeyPersonnelAttendanceFactoryCodeFromLabel('南昌-制造-示例客户库'), 'oracle-nc-xm-mesncmistb')
assert.equal(resolveKeyPersonnelAttendanceFactoryCodeFromLabel('南昌组包'), 'oracle-nc-xm-mesncmistb')

const legacyNcOptions = cascadeKeyPersonnelAttendanceFilterOptions(
  [{ routeId: 'KBN08_NC_MFG3', factoryCode: 'LCT_MESNC', mfgDeptName: '制造三部' }],
  { base: '南昌' },
)
assert.equal(legacyNcOptions.accountSet?.includes('南昌-制造-制造三部'), true)
assert.equal(legacyNcOptions.accountSet?.some((label) => label.includes('组包')), false)
assert.equal(resolveKeyPersonnelAttendanceFactoryCodeFromLabel('南昌-制造-三星库'), 'LCT_MESNCKSG')
assert.equal(resolveKeyPersonnelAttendanceFactoryCodeFromLabel('南昌-制造-SMT库'), 'LCT_MESNCSMT')

assert.equal(
  resolveKeyPersonnelAttendanceRouteId(KBN08_REGISTERED_ROUTES, {
    base: '惠州', accountSet: '惠州3号楼SMT',
  }),
  'KBN08_HZ_3H_SMT',
)

assert.equal(normalizeKeyPersonnelAttendanceRate(1.2, 12, 10), 120)
assert.equal(normalizeKeyPersonnelAttendanceRate(0.92, 92, 100), 92)
assert.equal(normalizeKeyPersonnelAttendanceRate(120, null, null), 120)

assert.deepEqual(
  mergeKeyPersonnelAttendanceOracleCascade(
    KBN08_REGISTERED_ROUTES,
    { base: '南昌', accountSet: '南昌-制造-示例客户库' },
    { department: ['制造三部', '制造四部', '包装部'] },
  ).department,
  ['制造三部', '制造四部', '包装部'],
)

assert.deepEqual(
  mergeKeyPersonnelAttendanceOracleCascade(
    KBN08_REGISTERED_ROUTES,
    { base: '南昌', accountSet: '南昌-制造-示例客户库' },
    { discoveryFailed: true },
  ).department,
  [],
)

assert.deepEqual(
  mergeKeyPersonnelAttendanceOracleCascade(
    KBN08_REGISTERED_ROUTES,
    { base: '南昌', accountSet: '南昌-制造-SMT库' },
    {},
  ).department,
  [],
)

const sortDepartments = (values: string[]) =>
  [...values].sort((left, right) => left.localeCompare(right, 'zh-CN'))

assert.deepEqual(
  sortDepartments(
    mergeKeyPersonnelAttendanceOracleCascade(
      KBN08_REGISTERED_ROUTES,
      { base: '南昌', accountSet: '南昌-制造-SMT库' },
      { department: ['制造一部', '制造一部二科', '制造六部'] },
    ).department || [],
  ),
  sortDepartments(['制造一部', '制造一部二科', '制造六部']),
)

assert.deepEqual(
  sortDepartments(
    filterKeyPersonnelAttendanceOracleDepartments(
      KBN08_REGISTERED_ROUTES,
      { base: '南昌', accountSet: '南昌-制造-SMT库' },
      ['NCLINE', '制造一部', '制造一部二科', '制造二部', '制造六部'],
    ),
  ),
  sortDepartments(['制造一部', '制造一部二科', '制造二部', '制造六部']),
)

assert.deepEqual(
  sortDepartments(
    mergeKeyPersonnelAttendanceOracleCascade(
      KBN08_REGISTERED_ROUTES,
      { base: '南昌', accountSet: '南昌-制造-SMT库' },
      { department: ['NCLINE', '制造一部', '制造一部二科', '制造二部', '制造六部'] },
    ).department || [],
  ),
  sortDepartments(['制造一部', '制造一部二科', '制造二部', '制造六部']),
)

assert.deepEqual(
  sortDepartments(
    listKeyPersonnelAttendanceRoutableDepartments(KBN08_REGISTERED_ROUTES, {
      base: '南昌',
      accountSet: '南昌-制造-SMT库',
    }),
  ),
  sortDepartments(['制造一部', '制造一部二科', '制造二部', '制造六部']),
)

assert.equal(
  resolveKeyPersonnelAttendanceRouteId(KBN08_REGISTERED_ROUTES, {
    base: '南昌',
    accountSet: '南昌-制造-SMT库',
    department: 'NCLINE',
  }),
  null,
)

assert.equal(
  resolveKeyPersonnelAttendanceRouteId(KBN08_REGISTERED_ROUTES, {
    base: '惠州',
    accountSet: '惠州-制造-制造一部',
    department: '制造一部',
  }),
  'KBN08_HZ_MD1',
)

assert.equal(
  resolveKeyPersonnelAttendanceRouteId(KBN08_REGISTERED_ROUTES, {
    base: '南昌',
    accountSet: '南昌-制造-华为库',
    department: '制造二部',
  }),
  'KBN08_NC_HW',
)

assert.deepEqual(
  filterKeyPersonnelAttendanceOracleDepartments(
    KBN08_REGISTERED_ROUTES,
    { base: '南昌', accountSet: '南昌-制造-华为库' },
    ['制造六部'],
  ),
  ['制造六部'],
)

assert.deepEqual(
  filterKeyPersonnelAttendanceOracleDepartments(
    [{ routeId: 'KBN08_NC_HW', factoryCode: 'LCT_MESNCHW', mfgDeptName: '制造三部', businessDateInt: 20260813 }],
    { base: '南昌', accountSet: '南昌-制造-华为库' },
    ['制造六部'],
  ),
  ['制造六部'],
)

assert.equal(
  resolveKeyPersonnelAttendanceRouteId(KBN08_REGISTERED_ROUTES, {
    base: '南昌',
    accountSet: '南昌-制造-荣耀库',
    department: '制造五部',
  }),
  'KBN08_NC_SHR',
)

assert.equal(
  resolveKeyPersonnelAttendanceRouteId(KBN08_REGISTERED_ROUTES, {
    base: '南昌',
    accountSet: '南昌-制造-示例客户库',
    department: '制造三部',
  }),
  'KBN08_NC_MFG3',
)

assert.equal(
  resolveKeyPersonnelAttendanceRouteId(
    [{ routeId: 'KBN08_NC_MFG3', factoryCode: 'LCT_MESNC', mfgDeptName: '制造三部', businessDateInt: 20260813 }],
    { base: '南昌', accountSet: '南昌-制造-示例客户库', department: '制造三部' },
  ),
  'KBN08_NC_MFG3',
)

assert.deepEqual(
  toKeyPersonnelAttendanceWorkOrderQuery({
    base: '南昌',
    accountSet: '南昌-制造-示例客户库',
    department: '制造三部',
  }),
  {
    base: '南昌',
    accountSet: '南昌-制造-示例客户库',
    department: '南昌组包',
  },
)

assert.deepEqual(
  toKeyPersonnelAttendanceWorkOrderQuery({
    base: '南昌',
    accountSet: '南昌-制造-华为库',
    department: '制造六部',
  }),
  {
    base: '南昌',
    accountSet: '南昌-制造-华为库',
    department: '南昌基地制造二部',
  },
)

assert.deepEqual(
  toKeyPersonnelAttendanceWorkOrderQuery({
    base: '南昌',
    accountSet: '南昌-制造-SMT库',
    department: '制造一部',
  }),
  {
    base: '南昌',
    accountSet: '南昌-制造-SMT库',
    department: '南昌SMT',
  },
)

assert.match(filters, /fetchKeyPersonnelAttendanceRoutes/)
assert.match(filters, /KEY_PERSONNEL_ATTENDANCE_BACKEND_CODE/)
assert.match(dashboard, /fetchKeyPersonnelAttendanceSnapshot/)
assert.match(dashboard, /<div class="dashboard-container">/)
assert.doesNotMatch(dashboard, /snapshotStatus/)
assert.doesNotMatch(dashboard, /apiDisplay\.showBanner\.value \|\| apiDisplay\.phase\.value === 'empty'/)
assert.match(portal, /accountSet/)
assert.match(portal, /fetchKeyPersonnelAttendanceDepartments/)
assert.match(portal, /placeholder: '选填，选账套后加载'/)   // 提示去括号，且不超过 11 字（用户口径）
assert.doesNotMatch(portal, /isKeyPersonnelAttendanceDepartmentRequired/)
assert.match(portal, /制程段/)

console.log('KBN-08 key personnel attendance portal validation passed')
