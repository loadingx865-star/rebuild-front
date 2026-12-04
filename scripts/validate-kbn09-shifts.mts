import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  currentEquipmentMaintenanceShift,
  resolveEquipmentMaintenanceShift,
  withEquipmentMaintenanceShiftDefault,
  equipmentMaintenanceShiftLines,
} from '../src/api/kbn09EquipmentMaintenanceMapping.ts'
import { fetchEquipmentMaintenanceSnapshot } from '../src/api/legacyDashboardSnapshots.ts'
import { clearDashboardSnapshotCache } from '../src/api/dashboardSnapshots.ts'
import { httpClient } from '../src/api/http.ts'

let checks = 0
async function test(name: string, run: () => void | Promise<void>) {
  await run()
  checks += 1
  console.log(`OK ${name}`)
}
const day = new Date('2026-11-11T12:00:00+08:00')
const night = new Date('2026-11-12T00:00:00+08:00')
await test('Shanghai day/night boundaries and midnight', () => {
  for (const [time, expected] of [
    ['2026-11-11T07:59:59.999+08:00', '夜班'],
    ['2026-11-11T08:00:00+08:00', '白班'],
    ['2026-11-11T19:59:59.999+08:00', '白班'],
    ['2026-11-11T20:00:00+08:00', '夜班'],
    ['2026-11-12T00:00:00+08:00', '夜班'],
  ]) assert.equal(currentEquipmentMaintenanceShift(new Date(time!)), expected)
})
await test('default, explicit single/both, URL arrays and duplicate values', () => {
  assert.equal(resolveEquipmentMaintenanceShift(undefined, day), '白班')
  assert.equal(resolveEquipmentMaintenanceShift('', night), '夜班')
  assert.equal(resolveEquipmentMaintenanceShift(null, night), '夜班')
  assert.equal(resolveEquipmentMaintenanceShift('夜班', day), '夜班')
  assert.equal(resolveEquipmentMaintenanceShift('白班', night), '白班')
  assert.equal(resolveEquipmentMaintenanceShift(['N', 'D', 'N'], day), '白班,夜班')
  const query = Object.fromEntries(new URLSearchParams('shift=%E5%A4%9C%E7%8F%AD%2C%E7%99%BD%E7%8F%AD'))
  assert.equal(resolveEquipmentMaintenanceShift(query.shift, night), '白班,夜班')
  assert.deepEqual(withEquipmentMaintenanceShiftDefault({ base: '惠州', shift: '白班,夜班' }, night),
    { base: '惠州', shift: '白班,夜班' })
  assert.deepEqual(withEquipmentMaintenanceShiftDefault({ base: '惠州' }, night), { base: '惠州', shift: '夜班' })
})
await test('empty selected matrix differs from missing old payload', () => {
  assert.deepEqual(equipmentMaintenanceShiftLines({ shiftLines: { 白班: [] } }, '白班'), [])
  assert.equal(equipmentMaintenanceShiftLines({ lines: [] }, '白班'), null)
})
const line = (name: string, status: string) => ({ sscode: name, processes: [{ processIndex: 1, processName: '检查', status }] })
const dayWeek = {
  lines: [line('UNCHANGED-ALL', '审核OK')],
  shiftLines: {
    白班: [line('DAY', '点检OK')],
    夜班: [line('NIGHT', '审核NG')],
    '白班,夜班': [line('DAY', '点检OK'), line('NIGHT', '审核NG')],
  },
  sourceUpdatedAt: '2026-11-11T04:00:00Z',
}
const period = (status: string) => ({ planDay: '20261101', lastDay: '', status })
const periodicLine = (name: string) => ({ sscode: name, month: period('审核OK'), quarter: period('点检NG'), year: period('待点检') })
const rate = (percent: string) => ({ monthRate: percent, quarterRate: percent, yearRate: percent })
const mqy = {
  lines: [periodicLine('UNCHANGED-ALL')],
  shiftLines: { 白班: [periodicLine('DAY-MQY')], 夜班: [], '白班,夜班': [periodicLine('DAY-MQY')] },
  shiftAchievementRates: { 白班: rate('100.00%'), 夜班: rate('0.00%'), '白班,夜班': rate('66.67%') },
}
const originalAdapter = httpClient.defaults.adapter
let responseBody: unknown = { components: { dayWeekStatus: dayWeek, mqyStatus: mqy, maintainAchievementRate: rate('99.00%') } }
let responseStatus = 200
const requests: Array<{ url: string; etag: unknown }> = []
httpClient.defaults.adapter = async (config) => {
  assert.match(config.url || '', /EQUIPMENT_MAINTENANCE\/routes\//)
  requests.push({ url: config.url || '', etag: config.headers?.['If-None-Match'] })
  return { config, status: responseStatus, statusText: 'test', headers: { etag: '"shift-complete"' }, data: responseStatus === 304 ? '' : responseBody }
}
try {
  clearDashboardSnapshotCache('EQUIPMENT_MAINTENANCE')
  for (const dateType of ['daily', 'weekly']) {
    await test(`${dateType} single/both remaps same ETag cache on 304`, async () => {
      responseStatus = 200
      const first = await fetchEquipmentMaintenanceSnapshot({ routeId: 'kbn09-hz-dept3-day', dateType, shift: '白班' })
      assert.equal(first.error, null)
      assert.deepEqual(first.data?.equipmentTreeData.map((row: any) => row.name), ['DAY'])
      responseStatus = 304
      const second = await fetchEquipmentMaintenanceSnapshot({ routeId: 'kbn09-hz-dept3-day', dateType, shift: '夜班' })
      assert.equal(second.notModified, true)
      assert.deepEqual(second.data?.equipmentTreeData.map((row: any) => row.name), ['NIGHT'])
      assert.equal((second.data?.equipmentTreeData[0] as any).children[0].status, '审核NG')
      assert.equal(requests.at(-1)?.etag, '"shift-complete"')
      const both = await fetchEquipmentMaintenanceSnapshot({ routeId: 'kbn09-hz-dept3-day', dateType, shift: ['N', 'D'] })
      assert.deepEqual(both.data?.equipmentTreeData.map((row: any) => row.name), ['DAY', 'NIGHT'])
      assert.equal(both.data?.sourceUpdatedAt, dayWeek.sourceUpdatedAt)
      assert.deepEqual(dayWeek.lines.map(row => row.sscode), ['UNCHANGED-ALL'])
    })
  }
  await test('MQY shift-specific lines and rates survive 304, including empty night', async () => {
    responseStatus = 200
    const query = { routeId: 'kbn09-hz-dept3-day', dateType: 'monthlyquarterlyyearly' }
    const first = await fetchEquipmentMaintenanceSnapshot({ ...query, shift: '白班' })
    assert.deepEqual(first.data?.equipmentTreeData.map((row: any) => row.name), ['DAY-MQY'])
    assert.deepEqual(first.data?.periodicMaintenancePlans.map((row: any) => row.completionRate), [100, 100, 100])
    responseStatus = 304
    const empty = await fetchEquipmentMaintenanceSnapshot({ ...query, shift: '夜班' })
    assert.equal(empty.error, null)
    assert.deepEqual(empty.data?.equipmentTreeData, [])
    assert.deepEqual(empty.data?.periodicMaintenancePlans.map((row: any) => row.completionRate), [0, 0, 0])
    const both = await fetchEquipmentMaintenanceSnapshot({ ...query, shift: '夜班,白班' })
    assert.deepEqual(both.data?.periodicMaintenancePlans.map((row: any) => row.completionRate), [66.67, 66.67, 66.67])
  })
  await test('old cached payload never masquerades as selected-shift data or an empty result', async () => {
    responseBody = { components: { dayWeekStatus: { lines: dayWeek.lines } } }
    responseStatus = 200
    const query = { routeId: 'kbn09-hz-dept3-day', shift: '白班' }
    const old = await fetchEquipmentMaintenanceSnapshot(query)
    assert.equal(old.data, null)
    assert.equal(old.error?.code, 'INVALID_RESPONSE')
    responseStatus = 304
    const stale = await fetchEquipmentMaintenanceSnapshot({ ...query, shift: '夜班' })
    assert.equal(stale.data, null)
    assert.equal(stale.error?.code, 'INVALID_RESPONSE')
    responseBody = { components: { dayWeekStatus: dayWeek } }
    responseStatus = 200
    const fresh = await fetchEquipmentMaintenanceSnapshot(query)
    assert.deepEqual(fresh.data?.equipmentTreeData.map((row: any) => row.name), ['DAY'])
  })
} finally {
  httpClient.defaults.adapter = originalAdapter
  clearDashboardSnapshotCache('EQUIPMENT_MAINTENANCE')
}
await test('Portal exposes multiselect and restores defaults only in equipment blocks', () => {
  const source = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  const fields = source.slice(source.indexOf('  equipment_maintenance: ['), source.indexOf('\n  zero_defect:', source.indexOf('  equipment_maintenance: [')))
  assert.match(fields, /key: 'shift'[\s\S]*?multiple: true/)
  assert.match(fields, /options: \[\.\.\.EQUIPMENT_MAINTENANCE_SHIFTS\]/)
  assert.equal((source.match(/withEquipmentMaintenanceShiftDefault\(pruneEquipmentMaintenanceBoardLineValue/g) || []).length, 2)
})
console.log(`${checks} KBN09 shift development checks passed`)
