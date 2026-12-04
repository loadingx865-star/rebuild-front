import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  isPersonnelPhotoUrl,
  isSafeStaticPhotoUrl,
  personnelPhotoUrl,
} from '../src/api/personnelPhotos.ts'

const component = readFileSync(
  fileURLToPath(new URL('../src/components/dashboard/PersonnelPhotoImage.vue', import.meta.url)),
  'utf8',
)
const photoApi = readFileSync(
  fileURLToPath(new URL('../src/api/personnelPhotos.ts', import.meta.url)),
  'utf8',
)
const dutyPanel = readFileSync(
  fileURLToPath(new URL('../src/components/dashboard/DutyStaffPanel.vue', import.meta.url)),
  'utf8',
)
const smtProduction = readFileSync(
  fileURLToPath(new URL('../src/api/smtProduction.ts', import.meta.url)),
  'utf8',
)
const boardTest = readFileSync(
  fileURLToPath(new URL('../src/views/dashboard/BoardTestStatusDashboard.vue', import.meta.url)),
  'utf8',
)

assert.equal(personnelPhotoUrl(' U001 '), '/v1/personnel-photos/U001.jpg')
assert.equal(personnelPhotoUrl('U/001'), '')
assert.equal(personnelPhotoUrl(''), '')
assert.equal(isPersonnelPhotoUrl('/v1/personnel-photos/U001.jpg'), true)
assert.equal(isPersonnelPhotoUrl('/v1/personnel-photos/U%2F001.jpg'), false)
assert.equal(isPersonnelPhotoUrl('ftp://source.example/photos/U001.jpg'), false)
assert.equal(isSafeStaticPhotoUrl('/assets/staff/leader.png'), true)
assert.equal(isSafeStaticPhotoUrl('https://static.example/staff/leader.png'), true)
const credentialedStaticUrl = new URL('https://static.example/staff/leader.png')
credentialedStaticUrl.username = 'test-user'
credentialedStaticUrl.password = 'test-password'
assert.equal(isSafeStaticPhotoUrl(credentialedStaticUrl.toString()), false)
assert.equal(isSafeStaticPhotoUrl('ftp://source.example/photos/U001.jpg'), false)

assert.match(photoApi, /httpClient\.get\<Blob\>/)
assert.match(photoApi, /responseType:\s*'blob'/)
assert.match(component, /AbortController/)
assert.match(component, /URL\.createObjectURL/)
assert.match(component, /URL\.revokeObjectURL/)
assert.match(component, /v-bind="\$attrs"/)
assert.match(component, /:alt="alt"/)
assert.match(component, /:draggable="draggable"/)
assert.match(dutyPanel, /<PersonnelPhotoImage/)
assert.match(smtProduction, /photoUrl:\s*personnelPhotoUrl\(employeeId\)/)
assert.match(boardTest, /<PersonnelPhotoImage/)
assert.match(boardTest, /@load="scheduleDetailContentHeightReport"/)
assert.match(boardTest, /@error="handleDetailStaffImageError"/)
assert.doesNotMatch(dutyPanel, /<img[^>]+:src="member\.photoUrl"/)
assert.doesNotMatch(boardTest, /<img[^>]+:src="(?:staff|row)\./)

process.stdout.write('Personnel photo contract validation passed\n')
