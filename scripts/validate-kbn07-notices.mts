import assert from 'node:assert/strict'
import { mapStaffQualificationLineStaffs } from '../src/api/kbn07StaffQualificationMapping.ts'

const mapped = mapStaffQualificationLineStaffs({ warnings: ['提示一', '提示二'], newEmployees: ['新增一', '新增二'] })
assert.deepEqual(mapped.warningLines, ['提示一', '提示二', '新增岗位：新增一', '新增岗位：新增二'])
assert.deepEqual(mapped.newPersonList, ['新增一', '新增二'])
assert.deepEqual(mapStaffQualificationLineStaffs({ warnings: [], newEmployees: [] }).warningLines, [])
assert.deepEqual(mapStaffQualificationLineStaffs({ newEmployees: ['新增一'] }).warningLines, ['新增岗位：新增一'])
assert.deepEqual(mapStaffQualificationLineStaffs({ warnings: [null, {}, '有效提示'], newEmployees: null }).warningLines, ['有效提示'])

// 当前后端字段：warmingText 每段一行，优先于旧 warnings/newEmployees/replacedEmployees。
const warming = mapStaffQualificationLineStaffs({
  warmingText: ['关键岗位实习人员A已实习183天，请留意', '普通岗位新增：B、;被替换：C、', ''],
  warnings: ['旧提示'], newEmployees: ['旧新增'], replacedEmployees: ['旧替换'],
})
assert.deepEqual(warming.warningLines, ['关键岗位实习人员A已实习183天，请留意', '普通岗位新增：B、;被替换：C、', ''])
assert.deepEqual(warming.newPersonList, [])
assert.deepEqual(mapStaffQualificationLineStaffs({ warmingText: [] }).warningLines, [])
process.stdout.write('KBN07 notice string mapping development regressions passed\n')
