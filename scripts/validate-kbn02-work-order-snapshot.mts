import assert from 'node:assert/strict'
import { cascadeWorkOrderSnapshotFilterOptions, unwrapWorkOrderSnapshotPayload } from '../src/api/kbn02WorkOrderPortalSnapshot.ts'

const payload = {
  segments: [
    { segCode: 'SEG-A', segName: '组装一车间' },
    { segCode: 'SEG-B', segName: 'SMT车间' },
  ],
  rows: [
    {
      segCode: 'SEG-A',
      segName: '组装一车间',
      sscode: '23F01',
      matModel: '项目X',
      mocode: 'MO123',
      username: '张三',
      itemCode: 'ITEM001',
      processSection: '组装',
    },
    {
      segCode: 'SEG-B',
      segName: 'SMT车间',
      sscode: '24S04',
      matModel: '项目Y',
      mocode: 'MO456',
      username: '李四',
      itemCode: 'ITEM002',
      processSection: '贴片',
    },
  ],
}

const initial = cascadeWorkOrderSnapshotFilterOptions(payload, {
  base: '惠州',
  department: '惠州SMT',
})

assert.deepEqual(initial.workshop, ['组装一车间', 'SMT车间'])
assert.deepEqual(initial.processSection, [])

const narrowed = cascadeWorkOrderSnapshotFilterOptions(payload, {
  base: '惠州',
  department: '惠州SMT',
  workshop: '组装一车间',
  processSection: '组装',
  line: '23F01',
  project: '项目X',
  workOrder: 'MO123',
  leader: '张三',
})

assert.deepEqual(narrowed.partNumber, ['ITEM001'])

const rowOnlyPayload = {
  segments: [],
  rows: [
    { segCode: 'FA3', sscode: '22P09', matModel: 'QM233', mocode: 'MO1', username: 'A', itemCode: 'I1', processSection: '贴片' },
    { segCode: 'PK2', sscode: '22P01', matModel: 'QM234', mocode: 'MO2', username: 'B', itemCode: 'I2', processSection: '包装' },
  ],
}

const rowOnly = cascadeWorkOrderSnapshotFilterOptions(rowOnlyPayload, {
  base: '惠州',
  department: '惠州SMT',
})
assert.deepEqual(rowOnly.workshop, ['FA3', 'PK2'])

const rowOnlyNamedPayload = {
  segments: [
    { segCode: 'FA3', segName: 'SMT一车间' },
    { segCode: 'PK2', segName: '包装二车间' },
  ],
  rows: rowOnlyPayload.rows,
}

const rowOnlyWithNames = cascadeWorkOrderSnapshotFilterOptions(rowOnlyNamedPayload, {
  base: '惠州',
  department: '惠州SMT',
})
assert.deepEqual(rowOnlyWithNames.workshop, ['包装二车间', 'SMT一车间'])
assert.deepEqual(
  cascadeWorkOrderSnapshotFilterOptions(rowOnlyNamedPayload, {
    base: '惠州',
    department: '惠州SMT',
    workshop: 'SMT一车间',
    processSection: '贴片',
  }).line,
  ['22P09'],
)

assert.deepEqual(
  cascadeWorkOrderSnapshotFilterOptions(payload, {
    base: '惠州',
    department: '惠州SMT',
    workshop: '组装一车间',
  }).processSection,
  ['组装'],
)

const envelopeSnapshot = {
  schemaVersion: 2,
  components: {
    workOrderWip: {
      segments: [{ segCode: 'SEG-A', segName: '组装一车间' }],
      rows: [{ segCode: 'SEG-A', segName: '组装一车间', sscode: '23F01', matModel: '项目X', mocode: 'MO123', username: '张三', itemCode: 'ITEM001' }],
    },
  },
}
const unwrapped = unwrapWorkOrderSnapshotPayload(envelopeSnapshot)
assert.equal(unwrapped.segments?.length, 1)
assert.equal(unwrapped.rows?.length, 1)
assert.deepEqual(
  cascadeWorkOrderSnapshotFilterOptions(envelopeSnapshot, {
    base: '惠州',
    department: '惠州制造三部',
  }).workshop,
  ['组装一车间'],
)

console.log('✓ KBN-02 snapshot cascade validation passed')
