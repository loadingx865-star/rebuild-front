import assert from 'node:assert/strict'

const memoryStore = new Map<string, string>()
// @ts-expect-error test shim
globalThis.localStorage = {
  getItem: (key: string) => memoryStore.get(key) ?? null,
  setItem: (key: string, value: string) => {
    memoryStore.set(key, value)
  },
  removeItem: (key: string) => {
    memoryStore.delete(key)
  },
}

import {
  applyFilterLastPreset,
  buildFilterLastPresetStorageKey,
  readFilterLastPreset,
  saveFilterLastPreset,
} from '../src/utils/filterLastPreset.ts'

const dashboardCode = 'smt_paste_head_usage'

const storageKey = buildFilterLastPresetStorageKey(dashboardCode)
assert.match(storageKey, /::smt_paste_head_usage$/)

saveFilterLastPreset(dashboardCode, {
  workshop: 'N4',
  line: 'N4SMT01',
  empty: '',
})

const saved = readFilterLastPreset(dashboardCode)
assert.ok(saved)
assert.equal(saved?.filterValues.workshop, 'N4')
assert.equal(saved?.filterValues.line, 'N4SMT01')
assert.equal(saved?.filterValues.empty, '')

const merged = applyFilterLastPreset(dashboardCode, {
  workshop: '',
  line: '',
  model: 'default',
})
assert.equal(merged.workshop, 'N4')
assert.equal(merged.line, 'N4SMT01')
assert.equal(merged.model, 'default')

console.log('validate-filter-last-preset: ok')
