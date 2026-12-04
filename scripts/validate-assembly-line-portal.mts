import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  ASSEMBLY_LINE_ROUTE_BACKEND_CODE,
  isAssemblyLineDashboard,
  mapAssemblyLineSnapshotOptions,
  toWorkOrderSnapshotQuery,
} from '../src/api/assemblyLinePortalFilters.ts'
import {
  buildZeroDefectPortalQuery,
  cascadeZeroDefectFilterOptions,
  intersectZeroDefectLineOptions,
  listRegisteredZeroDefectLines,
  mergeZeroDefectOracleCascade,
  resolveZeroDefectDisplayShift,
  resolveZeroDefectRouteId,
  sanitizeZeroDefectFilterValues,
  syncZeroDefectFilterValues,
  ZERO_DEFECT_FILTER_CASCADE,
} from '../src/api/kbn06ZeroDefectPortalFilters.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const portal = readFileSync(
  fileURLToPath(new URL('../src/views/Portal.vue', import.meta.url)),
  'utf8',
)

test('assembly line dashboards exclude zero_defect', () => {
  assert.equal(isAssemblyLineDashboard('zero_defect'), false)
  assert.equal(isAssemblyLineDashboard('personnel_qualification'), false)
  assert.equal(isAssemblyLineDashboard('work_order_query'), false)
})

test('personnel qualification maps processSection for snapshot and keeps portal field keys', () => {
  const query = toWorkOrderSnapshotQuery('personnel_qualification', { process: '组装' })
  assert.equal(query.processSection, '组装')
  const fromSection = toWorkOrderSnapshotQuery('personnel_qualification', { processSection: '包装' })
  assert.equal(fromSection.processSection, '包装')
  const mapped = mapAssemblyLineSnapshotOptions('personnel_qualification', {
    workshop: ['A'],
    processSection: ['组装', '包装'],
    line: ['24S04'],
  })
  assert.deepEqual(mapped.processSection, ['组装', '包装'])
  assert.equal(mapped.process, undefined)
})

test('zero defect sanitize keeps line when oracle lists registered sscode', () => {
  const routes = [
    {
      routeId: 'KBN06_OTHER_LINE',
      factoryCode: 'LCT_MES01',
      bigsscode: '制造一部',
      segcode: 'FA7',
      sscode: '32KF01',
      shiftCode: 'DAY',
    },
  ]
  const sanitized = sanitizeZeroDefectFilterValues(
    routes,
    {
      base: '惠州',
      department: '惠州制造一部',
      workshop: '惠州制造一部',
      process: 'FA7',
      line: '32KF01',
      taktMinutes: '',
    },
    { workshop: ['惠州制造一部'], line: ['32KF01'] },
  )
  assert.equal(sanitized.line, '32KF01')
  assert.equal(sanitized.shiftCode, undefined)
})

test('zero defect sanitize keeps oracle-only workshop selection', () => {
  const routes = [
    {
      routeId: 'KBN06_DAY',
      factoryCode: 'LCT_MES01',
      bigsscode: '制造一部',
      segcode: 'FA7',
      sscode: '32KF01',
      shiftCode: 'DAY',
    },
  ]
  const sanitized = sanitizeZeroDefectFilterValues(
    routes,
    {
      base: '惠州',
      department: '惠州制造一部',
      workshop: '惠州制造二部',
      process: '',
      line: '',
      taktMinutes: '',
    },
    { workshop: ['惠州制造一部', '惠州制造二部', '惠州制造三部'] },
  )
  assert.equal(sanitized.workshop, '惠州制造二部')
})

test('zero defect sanitize does not auto-select cascade values', () => {
  const routes = [
    {
      routeId: 'KBN06_DAY',
      factoryCode: 'LCT_MESNC',
      bigsscode: '制造三部',
      segcode: 'NCPK',
      sscode: 'NA3P11',
      shiftCode: 'DAY',
    },
  ]
  const sanitized = sanitizeZeroDefectFilterValues(routes, { base: '惠州', line: '', taktMinutes: '' })
  assert.equal(sanitized.base, '')
  assert.equal(sanitized.department, '')
  assert.equal(sanitized.line, '')
  assert.equal(sanitized.taktMinutes, '')

  const synced = syncZeroDefectFilterValues(routes, { base: '惠州', line: '', taktMinutes: '' }, { autoFill: true })
  assert.equal(synced.base, '南昌')
  assert.equal(synced.line, 'NA3P11')
  assert.equal(synced.workshop, '制造三部')
  assert.equal(synced.process, 'NCPK')
})

test('zero defect department options include KBN-02 account set catalog for base', () => {
  const routes = [
    {
      routeId: 'KBN06_LCT_MES01_32KF01_DAY',
      factoryCode: 'LCT_MES01',
      bigsscode: '制造一部',
      segcode: 'FA7',
      sscode: '32KF01',
      shiftCode: 'DAY',
    },
  ]
  const options = cascadeZeroDefectFilterOptions(routes, { base: '惠州' })
  assert.ok(options.department?.includes('惠州制造一部'))
})

test('zero defect routes always resolve DAY route for line', () => {
  const routes = [
    {
      routeId: 'KBN06_DAY',
      factoryCode: 'LCT_MESNC',
      sscode: 'NA3F12',
      shiftCode: 'DAY',
    },
    {
      routeId: 'KBN06_NIGHT',
      factoryCode: 'LCT_MESNC',
      sscode: 'NA3F12',
      shiftCode: 'NIGHT',
    },
    {
      routeId: 'KBN06_OTHER',
      factoryCode: 'LCT_MESNC',
      sscode: 'NA3F11',
      shiftCode: 'DAY',
    },
  ]
  const routeId = resolveZeroDefectRouteId(routes, { base: '南昌', line: 'NA3F12', shiftCode: 'NIGHT' })
  assert.equal(routeId, 'KBN06_DAY')
  const options = cascadeZeroDefectFilterOptions(routes, { base: '南昌' })
  assert.deepEqual(options.line, ['NA3F12', 'NA3F11'])
  assert.equal(options.shiftCode, undefined)
})

test('zero defect route resolution ignores mismatched workshop from KBN-02 cascade', () => {
  const routes = [
    {
      routeId: 'KBN06_DAY',
      factoryCode: 'LCT_MESNC',
      bigsscode: '制造三部',
      segcode: 'NCPK',
      sscode: 'NA3P11',
      shiftCode: 'DAY',
    },
  ]
  const routeId = resolveZeroDefectRouteId(routes, {
    base: '南昌',
    department: '南昌组包',
    line: 'NA3P11',
    workshop: 'KBN-02车间名称',
    process: '不匹配制程段',
  })
  assert.equal(routeId, 'KBN06_DAY')
})

test('zero defect route resolution picks first line when unset', () => {
  const routes = [
    { routeId: 'KBN06_A', factoryCode: 'LCT_MESNC', sscode: 'NA3F11', shiftCode: 'DAY' },
    { routeId: 'KBN06_B', factoryCode: 'LCT_MESNC', sscode: 'NA3F12', shiftCode: 'DAY' },
  ]
  assert.equal(
    resolveZeroDefectRouteId(routes, { base: '南昌', department: '南昌组包' }),
    'KBN06_A',
  )
  assert.equal(
    resolveZeroDefectRouteId(routes, { base: '南昌', department: '南昌组包', line: 'NA3F12' }),
    'KBN06_B',
  )
})

test('zero defect cascade separates department account set from workshop bigsscode', () => {
  const routes = [
    {
      routeId: 'KBN06_DAY',
      factoryCode: 'LCT_MESNC',
      bigsscode: '制造三部',
      sscode: 'NA3P11',
      shiftCode: 'DAY',
    },
  ]
  const options = cascadeZeroDefectFilterOptions(routes, { base: '南昌' })
  assert.deepEqual(options.department, ['南昌组包'])
  assert.deepEqual(options.workshop, ['制造三部'])
})

test('zero defect line options intersect snapshot and registered routes', () => {
  const intersected = intersectZeroDefectLineOptions(['NA3P11', 'NA3F12'], ['NA3F12', 'OTHER'])
  assert.deepEqual(intersected, ['NA3F12'])
})

test('zero defect route resolves from routeId convention when sscode missing in catalog', () => {
  const routes = [{ routeId: 'KBN06_LCT_MES01_32KF01_DAY', factoryCode: 'LCT_MES01' }]
  assert.equal(
    resolveZeroDefectRouteId(routes, {
      department: '惠州制造一部',
      line: '32KF01',
      shiftCode: '白班',
    }),
    'KBN06_LCT_MES01_32KF01_DAY',
  )
})

test('zero defect route resolves by account factory line shift even when base mismatches', () => {
  const routes = [
    {
      routeId: 'KBN06_LCT_MES01_32KF01_DAY',
      factoryCode: 'LCT_MES01',
      bigsscode: '制造一部',
      segcode: 'FA7',
      sscode: '32KF01',
      shiftCode: 'DAY',
    },
  ]
  assert.equal(
    resolveZeroDefectRouteId(routes, {
      base: '南昌',
      department: '惠州制造一部',
      workshop: '惠州制造一部',
      process: 'FA7',
      line: '32KF01',
      shiftCode: '白班',
    }),
    'KBN06_LCT_MES01_32KF01_DAY',
  )
})

test('zero defect route resolution respects process segment when multiple lines share base', () => {
  const routes = [
    {
      routeId: 'KBN06_PK',
      factoryCode: 'LCT_MESNC',
      bigsscode: '制造三部',
      segcode: 'NCPK',
      sscode: 'NA3P11',
      shiftCode: 'DAY',
    },
    {
      routeId: 'KBN06_SMT',
      factoryCode: 'LCT_MESNC',
      bigsscode: '制造三部',
      segcode: 'NCSMT',
      sscode: 'NA3F12',
      shiftCode: 'DAY',
    },
  ]
  assert.equal(
    resolveZeroDefectRouteId(routes, {
      base: '南昌',
      department: '南昌组包',
      workshop: '制造三部',
      process: 'NCPK',
      line: 'NA3P11',
    }),
    'KBN06_PK',
  )
  assert.equal(
    resolveZeroDefectRouteId(routes, {
      base: '南昌',
      department: '南昌组包',
      workshop: '制造三部',
      process: 'NCSMT',
      line: 'NA3F12',
    }),
    'KBN06_SMT',
  )
})

test('zero defect line options intersect oracle TBLSS with registered routes', () => {
  const routes = [
    { routeId: 'KBN06_LCT_MESSMT_24S08_DAY', factoryCode: 'LCT_MESSMT', bigsscode: '制造六部', segcode: 'SMT2', sscode: '24S08', shiftCode: 'DAY' },
  ]
  const merged = mergeZeroDefectOracleCascade(
    routes,
    { base: '惠州', department: '惠州SMT', workshop: '制造三部', process: 'FA2' },
    { line: ['23I01'] },
  )
  assert.deepEqual(merged.line, [])
  const sanitized = sanitizeZeroDefectFilterValues(
    routes,
    { base: '惠州', department: '惠州SMT', workshop: '制造三部', process: 'FA2', line: '23I01', shiftCode: '白班' },
    { workshop: ['制造三部'], process: ['FA2'], line: ['23I01'] },
  )
  assert.equal(sanitized.line, '')
})

test('zero defect line options intersect oracle list with registered lines for SMT2', () => {
  const routes = [
    { routeId: 'KBN06_LCT_MESSMT_24S08_DAY', factoryCode: 'LCT_MESSMT', bigsscode: '制造六部', segcode: 'SMT2', sscode: '24S08', shiftCode: 'DAY' },
  ]
  const merged = mergeZeroDefectOracleCascade(
    routes,
    { base: '惠州', department: '惠州SMT', workshop: '制造六部', process: 'SMT2' },
    { line: ['24S01', '24S08'] },
  )
  assert.deepEqual(merged.line, ['24S08'])
})

test('zero defect line options stay empty until process selected', () => {
  const routes = [
    { routeId: 'KBN06_LCT_MES01_32KF01_DAY', factoryCode: 'LCT_MES01', bigsscode: '制造一部', segcode: 'FA7', sscode: '32KF01', shiftCode: 'DAY' },
  ]
  const merged = mergeZeroDefectOracleCascade(
    routes,
    { base: '惠州', department: '惠州制造一部', workshop: '制造一部' },
    { line: ['32KF01'] },
  )
  assert.deepEqual(merged.line, [])
})

test('zero defect portal query injects routeId and default taktMinutes without shift', () => {
  const routes = [
    {
      routeId: 'KBN06_DAY',
      factoryCode: 'LCT_MESNC',
      bigsscode: '制造三部',
      segcode: 'NCPK',
      sscode: 'NA3P11',
      shiftCode: 'DAY',
    },
  ]
  const query = buildZeroDefectPortalQuery(routes, {
    base: '南昌',
    department: '南昌组包',
    workshop: '制造三部',
    process: 'NCPK',
    line: 'NA3P11',
    taktMinutes: '',
  })
  assert.equal(query.routeId, 'KBN06_DAY')
  assert.equal(query.taktMinutes, '10')
  assert.equal(query.shiftCode, undefined)
  assert.equal(query.workshop, '制造三部')
  assert.equal(query.process, 'NCPK')
})

test('Nanchang SMT N4SMT01 resolves to KBN06_LCT_MESNCSMT route', () => {
  const routes = [
    {
      routeId: 'KBN06_LCT_MESNCSMT_N4SMT01_DAY',
      factoryCode: 'LCT_MESNCSMT',
      bigsscode: '制造一部',
      segcode: 'SMT',
      sscode: 'N4SMT01',
      shiftCode: 'DAY',
    },
    {
      routeId: 'KBN06_LCT_MESNCSMT_N4SMT01_NIGHT',
      factoryCode: 'LCT_MESNCSMT',
      bigsscode: '制造一部',
      segcode: 'SMT',
      sscode: 'N4SMT01',
      shiftCode: 'NIGHT',
    },
    {
      routeId: 'KBN06_LCT_MESNCSMT_N4SMT02_DAY',
      factoryCode: 'LCT_MESNCSMT',
      bigsscode: '制造一部',
      segcode: 'SMT',
      sscode: 'N4SMT02',
      shiftCode: 'DAY',
    },
  ]
  const values = {
    base: '南昌',
    department: '南昌SMT',
    workshop: '制造一部',
    process: 'SMT',
    line: 'N4SMT01',
  }
  const query = buildZeroDefectPortalQuery(routes, values)
  assert.equal(query.routeId, 'KBN06_LCT_MESNCSMT_N4SMT01_DAY')
  assert.equal(query.shiftCode, undefined)
  assert.equal(query.line, 'N4SMT01')
  const merged = mergeZeroDefectOracleCascade(
    routes,
    values,
    { line: ['N4SMT01', 'N4SMT02', 'N4SMT99'] },
  )
  assert.deepEqual(merged.line, ['N4SMT01', 'N4SMT02'])
})

test('zero defect filter cascade order matches C# hierarchy', () => {
  assert.deepEqual(ZERO_DEFECT_FILTER_CASCADE, [
    'base',
    'department',
    'workshop',
    'process',
    'line',
    'taktMinutes',
  ])
})

test('zero defect route shift is fixed to DAY regardless of clock', () => {
  assert.equal(resolveZeroDefectDisplayShift(new Date('2026-08-31T21:00:00+08:00')), 'DAY')
  assert.equal(resolveZeroDefectDisplayShift(new Date('2026-08-31T10:00:00+08:00')), 'DAY')
})

test('Portal wires zero_defect to KBN-06 route catalog only', () => {
  assert.match(portal, /buildZeroDefectPortalQuery/)
  assert.match(portal, /sanitizeZeroDefectFilterValues/)
  assert.match(portal, /zero_defect: \['base', 'department', 'workshop', 'process', 'line', 'taktMinutes'\]/)
  assert.match(portal, /refreshZeroDefectFamilyRouteFilterOptions/)
  assert.match(portal, /const query = buildZeroDefectPortalQuery\(routes, filterValues\.value, getZeroDefectOracleCascadeOptions\(\)\)/)
  assert.match(portal, /clearDashboardRouteCatalog\('ZERO_DEFECT'\)/)
  assert.doesNotMatch(portal, /loadZeroDefectSnapshotCascade/)
})

test('Portal wires personnel_qualification to KBN-07 routes and zero-defect-family cascade', () => {
  assert.match(portal, /personnel_qualification: \[\.\.\.ZERO_DEFECT_FILTER_CASCADE\]/)
  assert.match(portal, /ZERO_DEFECT_FAMILY_FILTER_FIELDS/)
  assert.match(portal, /hasLoadedPersonnelQualificationFilterOptions/)
  assert.match(portal, /syncPersonnelQualificationFilterValues/)
  assert.match(portal, /buildPersonnelQualificationPortalQuery/)
})

test('assembly line filters use WORK_ORDER_WIP_GENERAL backend code', () => {
  assert.equal(ASSEMBLY_LINE_ROUTE_BACKEND_CODE, 'WORK_ORDER_WIP_GENERAL')
})

const failed = results.filter((item) => !item.ok)
if (failed.length > 0) {
  console.error('Assembly line portal validation failed:')
  failed.forEach((item) => console.error(`  ✗ ${item.name}: ${item.message}`))
  process.exit(1)
}

console.log(`Assembly line portal validation passed (${results.length} checks)`)
