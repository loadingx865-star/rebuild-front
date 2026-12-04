import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { effectScope, shallowRef } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { adaptKbn01SnapshotToSmtProduction } from '../src/api/smtProduction.ts'
import { createDefectDetailsContext, useDefectDetailsDialog } from '../src/composables/useDefectDetailsDialog.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import type { Kbn01DefectRank, Kbn01LineDashboardSnapshot, Kbn01RouteOption } from '../src/types/kbn01.ts'
import type { SmtProductionQuery, SmtProductionResponse } from '../src/types/smtProduction.ts'

// Node data-module development checks only. Transport is not called and no browser is started.
const query: SmtProductionQuery = {
  customer: 'OV', processSection: 'SMT', line: '23S10', mode: '正常',
  date: '2026-11-10', routeId: 'CHECK-NC', lineBoardVariant: 'GENERAL',
}
const route: Kbn01RouteOption = {
  routeId: query.routeId!, factoryCode: 'NC', bigsscode: 'CHECK', paramAlias: query.line,
  segcode: 'SMT', sscode: query.line, kanbanType: 'SMT', esdApplicable: false,
}
function rank(rankNo: number, rankingType: string, prefix: string): Kbn01DefectRank {
  return {
    rankNo, rankingType, failureDescription: '相同展示名', failureQty: 999, failureRatePct: 0.5,
    detailsAvailable: true,
    details: [0, 1, 2, 3].map(index => ({
      rankNo, sn: `${prefix}-DUPLICATE`, moCode: `MO-${index}`, sscode: query.line,
      failureDescription: '完整原因', status: '源提供状态',
    })),
  }
}
const legacyFirst = rank(1, 'FIRST_PASS', 'LEGACY-FIRST')
const legacyFinal = rank(1, 'FINAL_PASS', 'LEGACY-FINAL')
const smtFirst = rank(1, 'FIRST_PASS', 'SMT-FIRST')
const smtFinal = rank(1, 'FINAL_PASS', 'SMT-FINAL')
const general = [rank(4, 'FIRST_PASS', 'NOT-DISPLAYED'), rank(3, 'FIRST_PASS', 'GENERAL-3'),
  rank(1, 'FIRST_PASS', 'GENERAL-1'), rank(2, 'FIRST_PASS', 'GENERAL-2'), rank(1, 'FINAL_PASS', 'GENERAL-FINAL')]
const snapshot: Kbn01LineDashboardSnapshot = {
  snapshotVersion: 'VERSION-A', generatedAt: '2026-11-10T09:00:00+08:00',
  components: {
    workOrderSnapshot: {
      bizDate: '2026-11-10', shiftCode: 'S3_A',
      generalSmtMetrics: { firstTop3: [smtFirst], finalTop3: [smtFinal] },
    },
    processMetrics: { rows: [] }, hourlyTrend: { rows: [] }, esdStatus: { available: false },
    defectRanking: { rows: [legacyFirst, legacyFinal], generalRows: general },
  },
}
function adapt(variant: 'GENERAL' | 'HMI' = 'GENERAL') {
  return adaptKbn01SnapshotToSmtProduction({ ...query, lineBoardVariant: variant }, route, snapshot)
}
function dual(response: SmtProductionResponse) {
  assert.equal(response.regions.a9.variant, 'DUAL_TOP3')
  if (response.regions.a9.variant !== 'DUAL_TOP3') throw new Error('Expected dual TOP3')
  return response.regions.a9
}
const response = adapt()
assert.deepEqual(dual(response).firstTop3.map(row => row.rankNo), [1, 2, 3])
assert.equal(dual(response).firstTop3[0]!.details![0]!.sn, 'GENERAL-1-DUPLICATE')
assert.equal(dual(adapt('HMI')).firstTop3[0]!.details![0]!.sn, 'LEGACY-FIRST-DUPLICATE')
snapshot.components!.defectRanking.generalRows = []
assert.equal(dual(adapt()).firstTop3.length, 0, 'explicit empty GENERAL rows must override SMT and legacy')
assert.equal(dual(adapt()).finalTop3.length, 0)
assert.equal(dual(adapt()).detailsAvailable, true, 'GENERAL explicit empty is a complete empty ranking')
assert.equal(dual(adapt('HMI')).detailsAvailable, false, 'GENERAL readiness must not certify old HMI data')
assert.equal(dual(adapt('HMI')).firstTop3.length, 1, 'GENERAL emptiness does not clear HMI')
snapshot.components!.defectRanking.generalRows = null
assert.equal(dual(adapt()).firstTop3[0]!.details![0]!.sn, 'SMT-FIRST-DUPLICATE')
snapshot.components!.workOrderSnapshot.generalSmtMetrics = null
delete snapshot.components!.defectRanking.generalRows
assert.equal(dual(adapt()).firstTop3[0]!.details![0]!.sn, 'LEGACY-FIRST-DUPLICATE')
route.factoryCode = 'HZ'
assert.equal(dual(adapt()).finalTop3[0]!.details![0]!.sn, 'LEGACY-FINAL-DUPLICATE', 'HZ source remains unchanged')
snapshot.components!.defectRanking.rows = []
for (const marker of [undefined, false, true]) {
  snapshot.components!.defectRanking.detailsAvailable = marker
  assert.equal(dual(adapt()).detailsAvailable, marker === true, 'old versus complete empty legacy ranking')
}
const baseline = structuredClone(response)
const current = shallowRef(response)
const selected = shallowRef({ ...query })
const presentation = shallowRef<'default' | 'demo-hmi'>('default')
const enabled = shallowRef(true)
const scope = effectScope()
const dialog = scope.run(() => useDefectDetailsDialog(() => createDefectDetailsContext(
  current.value, selected.value, presentation.value, enabled.value,
)))!
try {
  for (const complete of [undefined, false, true]) {
    const empty = structuredClone(response)
    dual(empty).firstTop3 = []
    dual(empty).finalTop3 = []
    dual(empty).detailsAvailable = complete
    current.value = empty
    for (const group of ['FIRST_PASS', 'FINAL_PASS'] as const) {
      dialog.open(group)
      assert.equal(dialog.state.value!.error === '', complete === true, 'empty groups require component readiness')
      assert.equal(dialog.state.value!.rows.length, 0)
    }
  }
  current.value = response
  dialog.open('FIRST_PASS')
  assert.equal(dialog.state.value!.rows.length, 12, 'all details in displayed three ranks; no count equality or SN dedup')
  assert.equal(dialog.state.value!.rows[0]!.sn, 'GENERAL-1-DUPLICATE')
  assert.equal(dialog.state.value!.rows[11]!.sn, 'GENERAL-3-DUPLICATE')
  dialog.state.value!.rows[0]!.status = 'UI-COPY'
  assert.equal(dual(current.value).firstTop3[0]!.details![0]!.status, '源提供状态', 'dialog edits cannot mutate parent snapshot')
  dialog.open('FIRST_PASS', 2)
  assert.equal(dialog.state.value!.rows.length, 4, 'quantity click selects only that rank, even when names match')
  assert.ok(dialog.state.value!.rows.every(row => row.sn === 'GENERAL-2-DUPLICATE'))
  dialog.retry()
  assert.equal(dialog.state.value!.rankNo, 2, 'retry retains the selected rank')
  assert.equal(dialog.state.value!.rows.length, 4)
  dialog.open('FIRST_PASS', 0)
  assert.match(dialog.state.value!.error, /明细尚未就绪/)
  assert.equal(dialog.state.value!.rows.length, 0, 'unknown rank must never fall back to all ranks')
  dialog.open('FINAL_PASS', 1)
  assert.equal(dialog.state.value!.rows.length, 4)
  assert.equal(dialog.state.value!.rows[0]!.sn, 'GENERAL-FINAL-DUPLICATE')
  dialog.close()
  assert.equal(dialog.state.value, null)
  for (const [name, mutate] of [
    ['route', () => { selected.value = { ...selected.value, routeId: 'OTHER' } }],
    ['mode', () => { presentation.value = 'demo-hmi' }],
    ['version', () => { current.value = { ...current.value, snapshotVersion: 'VERSION-B' } }],
    ['shift', () => { const next = structuredClone(current.value); dual(next).shiftCode = 'S3_B'; current.value = next }],
    ['date', () => { const next = structuredClone(current.value); next.regions.a2.date = '2026-11-11'; current.value = next }],
    ['filter', () => { selected.value = { ...selected.value, model: 'OTHER' } }],
    ['hidden', () => { enabled.value = false }],
  ] as const) {
    current.value = structuredClone(baseline); selected.value = { ...query }; presentation.value = 'default'; enabled.value = true
    dialog.open('FIRST_PASS')
    assert.ok(dialog.state.value, name)
    mutate()
    assert.equal(dialog.state.value, null, `${name} synchronously closes snapshot-owned details`)
  }
  enabled.value = true
  for (const bad of [
    { detailsAvailable: undefined }, { detailsAvailable: false }, { details: undefined },
    { details: [{ rankNo: 1, sn: 'INCOMPLETE' }] },
  ]) {
    const next = structuredClone(baseline)
    Object.assign(dual(next).firstTop3[0]!, bad)
    current.value = next
    dialog.open('FIRST_PASS')
    assert.match(dialog.state.value!.error, /明细尚未就绪/)
    assert.equal(dialog.state.value!.rows.length, 0, 'partial details are not a successful empty dataset')
  }
  const empty = structuredClone(baseline)
  dual(empty).firstTop3.forEach(row => { row.details = [] })
  current.value = empty
  dialog.retry()
  assert.equal(dialog.state.value!.error, '', 'explicit available empty details are successful')
  assert.equal(dialog.state.value!.rows.length, 0)
  const nullable = structuredClone(baseline)
  dual(nullable).firstTop3[0]!.details![0]!.failureDescription = null
  dual(nullable).firstTop3[0]!.details![0]!.status = null
  current.value = nullable
  dialog.open('FIRST_PASS')
  assert.equal(dialog.state.value!.error, '', 'SQL null reason/status remain legitimate complete details')
  assert.equal(dialog.state.value!.rows[0]!.failureDescription, null)
  assert.equal(dialog.state.value!.rows[0]!.status, null)
  current.value = structuredClone(baseline)
  dialog.open('FIRST_PASS')
  current.value = { ...current.value, regions: { ...current.value.regions } }
  assert.ok(dialog.state.value, 'same-version auxiliary response update does not discard the open dialog')
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: 'development-next-session' }))
  getAuthCacheNamespace()
  assert.equal(dialog.state.value, null, 'logout/account change closes immediately')
  dialog.open('FIRST_PASS')
  assert.equal(dialog.state.value, null, 'old renderer cannot reopen old-owner data after session invalidation')
} finally {
  scope.stop()
  localStorage.removeItem('mioc-auth-snapshot')
  getAuthCacheNamespace()
}
dialog.open('FIRST_PASS')
assert.equal(dialog.state.value, null, 'disposed renderer cannot reopen')

const rendererPath = resolve(fileURLToPath(new URL('..', import.meta.url)), 'src/features/smt-production/ProductionDashboardRenderer.vue')
const renderer = readFileSync(rendererPath, 'utf8')
const { descriptor, errors } = parse(renderer)
assert.deepEqual(errors, [])
compileScript(descriptor, { id: 'defect-integration', inlineTemplate: true })
const triggers = [...descriptor.template!.content.matchAll(/<div\b[^>]*class="[^"]*defect-details-trigger[^"]*"[^>]*>/g)].map(match => match[0])
assert.equal(triggers.length, 5, 'HMI pair, standard combined loop and standard split pair all open the dialog')
for (const trigger of triggers) {
  assert.match(trigger, /role="button"/)
  assert.match(trigger, /aria-haspopup="dialog"/)
  assert.match(trigger, /@click="openDefectDetails\(/)
  assert.match(trigger, /@keydown.enter.prevent="openDefectDetails\(/)
  assert.match(trigger, /@keydown.space.prevent="openDefectDetails\(/)
}
console.log('PASS: GENERAL/HMI source isolation, explicit empty override, rank identity, complete duplicate details, readiness, scope/session/disposal lifetime and all five click/keyboard bindings; no real-data acceptance')

const rowElements = [...descriptor.template!.content.matchAll(/<div\b[^>]*class="(?:hmi-top3-row|top-row)"[^>]*>/g)].map(match => match[0])
assert.equal(rowElements.length, 5)
for (const row of rowElements) {
  assert.doesNotMatch(row, /@click|@keydown|role="button"/, 'row/name/percentage clicks bubble to the group')
}
const quantityTriggers = [...descriptor.template!.content.matchAll(/<(?:b|em)\b[^>]*>\s*{{ formatNumber\(row.count\) }}/g)].map(match => match[0])
assert.equal(quantityTriggers.length, 5)
for (const trigger of quantityTriggers) {
  assert.match(trigger, /@click.stop="openDefectDetails\([^,]+, row.rankNo \?\? 0\)"/)
  assert.match(trigger, /@keydown.enter.stop.prevent=/)
  assert.match(trigger, /@keydown.space.stop.prevent=/)
  assert.match(trigger, /role="button" tabindex="0"/)
}
console.log('PASS: only quantity selects its rank; other areas keep the whole-group action')
