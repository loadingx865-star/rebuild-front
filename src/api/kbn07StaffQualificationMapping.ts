/**
 * KBN-07 人员资质看板：ZERO_DEFECT_STAFF_QUALIFICATION / components.lineStaffs 映射。
 */

import { personnelPhotoUrl } from '@/api/personnelPhotos'

export interface PersonnelQualificationAttendanceGauge {
  required: number | null
  actual: number | null
  difference: number | null
  rate: number | null
}

export interface PersonnelQualificationLeaderCard {
  role: string
  name: string
  phone: string
  avatar?: string
  photoUrl?: string
}

export interface PersonnelQualificationInternItem {
  name: string
  days: number
}

export interface PersonnelQualificationDetailItem {
  name: string
  position: string
  days: number
  tone?: 'qualified' | 'intern' | 'abnormal'
  employeeId?: string
  line?: string
  certificateName?: string
  effectiveDate?: string
  expiryDate?: string
  avatar?: string
  photoUrl?: string
}

export interface PersonnelQualificationViewModel {
  generatedAt?: string
  sourceUpdatedAt?: string
  lineCode?: string
  personnelList: PersonnelQualificationLeaderCard[]
  lineAttendance: PersonnelQualificationAttendanceGauge
  keyPositionAttendance: PersonnelQualificationAttendanceGauge
  normalPositionAttendance: PersonnelQualificationAttendanceGauge
  internList: PersonnelQualificationInternItem[]
  newPersonList: string[]
  warningLines: string[]
  personnelDetails: PersonnelQualificationDetailItem[]
  multiPositionDetails?: PersonnelQualificationDetailItem[]
  dataSourceNote?: string
}

type RecordValue = Record<string, unknown>

const LEADERSHIP_ROLES = ['组长', 'PE', 'ME', 'IPQC'] as const

const SHENFEN_ROLE: Record<string, string> = {
  '2': '组长',
  '4': 'PE',
  '5': 'ME',
  '6': 'IPQC',
}

const STAFF_AVATAR_BY_ROLE: Record<string, string> = {
  组长: '/assets/staff/leader.png',
  PE: '/assets/staff/pe.png',
  ME: '/assets/staff/me.png',
  IPQC: '/assets/staff/ipqc.png',
}

function asRecord(value: unknown): RecordValue {
  return value && typeof value === 'object' ? (value as RecordValue) : {}
}

function asArray(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.filter((item): item is RecordValue => Boolean(item && typeof item === 'object')) : []
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function photoUrlFor(value: unknown): string | undefined {
  const userCode = text(value)
  if (!userCode) return undefined
  return text(personnelPhotoUrl(userCode)) || undefined
}

function personCode(value: RecordValue): string {
  return text(value.userCode) || text(value.employeeId)
}

function numberValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (!text(value)) return null
  const parsed = Number(text(value))
  return Number.isFinite(parsed) ? parsed : null
}

function emptyGauge(): PersonnelQualificationAttendanceGauge {
  return { required: 0, actual: 0, difference: 0, rate: 0 }
}

function buildAttendanceGauge(required: number | null, actual: number | null): PersonnelQualificationAttendanceGauge {
  return { required, actual,
    difference: required === null || actual === null ? null : actual - required,
    rate: required === null || actual === null || required === 0 ? null : Math.round(actual / required * 1000) / 10,
  }
}

function emptyLeadershipCards(): PersonnelQualificationLeaderCard[] {
  return LEADERSHIP_ROLES.map((role) => ({
    role,
    name: '—',
    phone: '—',
    avatar: STAFF_AVATAR_BY_ROLE[role],
  }))
}

function displayPhone(value: unknown): string {
  const phone = text(value)
  return phone || '—'
}

function isInternshipStatus(status: string): boolean {
  const normalized = status.trim().toLowerCase()
  if (!normalized) return false
  if (normalized === '1' || normalized === 'true') return true
  return /intern|train|实习|见习/.test(normalized)
}

function isKeyPositionFlag(value: unknown): boolean {
  const normalized = text(value).toLowerCase()
  return normalized === '1' || normalized === 'y' || normalized === 'true'
}

function isKeyPositionLabel(label: string): boolean {
  const value = label.trim()
  if (!value || value === '-') return false
  if (value.includes('关键')) return true
  if (/普通岗位|操作员/.test(value)) return false
  return /^ME$|^PE$|^IPQC$/i.test(value)
}

function classifyStaff(person: RecordValue): 'key' | 'normal' {
  if (isKeyPositionFlag(person.keyPositionFlag)) return 'key'
  const keyPosition = text(person.keyPosition)
  if (isKeyPositionLabel(keyPosition)) return 'key'
  for (const cert of asArray(person.certificates)) {
    if (isKeyPositionLabel(text(cert.certificateName))) return 'key'
  }
  return 'normal'
}

function mapAttendanceSummary(lineStaffs: RecordValue): RecordValue | null {
  const summary = asRecord(lineStaffs.attendanceSummary)
  if (!Object.keys(summary).length) return null
  return summary
}

/**
 * 班组关键角色的身份识别。
 *
 * 首选后端数值身份码（`SHENFEN_ROLE`，对应 C# 身份类型）；同时容忍后端/联调环境
 * 直接下发中文角色名（`组长` / `PE` / `ME` / `IPQC`）。后者若不容忍，左上角 4 张
 * 角色卡会全部退化成「—」（原型里这一区必须有姓名）。
 */
function resolveLeadershipRole(person: RecordValue): string {
  const identityType = text(person.identityType)
  const byCode = SHENFEN_ROLE[identityType]
  if (byCode) return byCode
  const label = identityType.toUpperCase()
  return (LEADERSHIP_ROLES as readonly string[]).find((role) => role.toUpperCase() === label) || ''
}

function mapLeadershipCards(
  lineStaffs: RecordValue,
  personnel: RecordValue[],
): PersonnelQualificationLeaderCard[] {
  const fromApi = asArray(lineStaffs.leadership)
  if (Array.isArray(lineStaffs.leadership)) {
    return fromApi.map(item => ({
      role: text(item.role),
      name: text(item.displayName) || '—',
      phone: displayPhone(item.phone),
      avatar: STAFF_AVATAR_BY_ROLE[text(item.role)],
      photoUrl: photoUrlFor(personCode(item)),
    }))
  }

  const cards = emptyLeadershipCards()
  for (const person of personnel) {
    const role = resolveLeadershipRole(person)
    if (!role) continue
    const index = cards.findIndex((card) => card.role === role)
    if (index < 0) continue
    cards[index] = {
      role,
      name: text(person.displayName) || '—',
      phone: displayPhone(person.phone),
      avatar: STAFF_AVATAR_BY_ROLE[role],
      photoUrl: photoUrlFor(personCode(person)),
    }
  }
  return cards
}

function isCertificateAbnormal(cert: RecordValue): boolean {
  const status = text(cert.status).toUpperCase()
  if (status && status !== 'VALID') return true
  const until = text(cert.validUntil)
  if (!until) return false
  const timestamp = Date.parse(until)
  return Number.isFinite(timestamp) && timestamp < Date.now()
}

function formatCertificateDate(value: unknown): string | undefined {
  const raw = text(value)
  return raw || undefined
}

function buildPersonnelDetails(
  personnel: RecordValue[],
  lineCode: string,
): PersonnelQualificationDetailItem[] {
  const details: PersonnelQualificationDetailItem[] = []

  for (const person of personnel) {
    const name = text(person.displayName)
    const employeeId = personCode(person)
    const keyPosition = text(person.keyPosition)
    const intern = isInternshipStatus(text(person.internshipStatus))
    const internDays = numberValue(person.internDays) ?? 0
    const certificates = asArray(person.certificates)

    if (certificates.length === 0) {
      details.push({
        name,
        position: keyPosition || '—',
        days: intern ? internDays : 0,
        tone: intern ? 'intern' : 'qualified',
        employeeId,
        line: lineCode,
        photoUrl: photoUrlFor(employeeId),
      })
      continue
    }

    for (const cert of certificates) {
      const position = text(cert.certificateName) || keyPosition || '—'
      const abnormal = isCertificateAbnormal(cert)
      details.push({
        name,
        position,
        days: intern ? internDays : 0,
        tone: abnormal ? 'abnormal' : intern ? 'intern' : 'qualified',
        employeeId,
        line: lineCode,
        certificateName: text(cert.certificateName) || undefined,
        effectiveDate: formatCertificateDate(cert.validFrom),
        expiryDate: formatCertificateDate(cert.validUntil),
        photoUrl: photoUrlFor(employeeId),
      })
    }
  }

  return details
}

function buildInternList(personnel: RecordValue[]): PersonnelQualificationInternItem[] {
  const interns: PersonnelQualificationInternItem[] = []
  const seen = new Set<string>()
  for (const person of personnel) {
    const internDays = numberValue(person.internDays) ?? 0
    const isIntern = isInternshipStatus(text(person.internshipStatus)) || internDays > 0
    if (!isIntern) continue
    const name = text(person.displayName)
    const userCode = text(person.userCode)
    const key = userCode || name
    if (!key || seen.has(key)) continue
    seen.add(key)
    interns.push({ name: name || userCode, days: internDays })
  }
  return interns
}

function buildWarningLines(lineStaffs: RecordValue, newPersonList: string[]): string[] {
  // 当前后端按数据集 J 直接下发 warmingText（每段一行）；旧字段仅作历史快照兼容。
  if (Array.isArray(lineStaffs.warmingText)) {
    return lineStaffs.warmingText.map((item) => text(item))
  }
  const warnings = (Array.isArray(lineStaffs.warnings) ? lineStaffs.warnings : [])
    .map((item) => text(item))
    .filter(Boolean)
  const replacements = (Array.isArray(lineStaffs.replacedEmployees) ? lineStaffs.replacedEmployees : []).map(text).filter(Boolean)
  return [...warnings, ...newPersonList.map(line => line.startsWith('新增岗位：') ? line : `新增岗位：${line}`),
    ...replacements.map(line => line.startsWith('被替换：') ? line : `被替换：${line}`)]
}

function buildNewPersonList(lineStaffs: RecordValue): string[] {
  const fromApi = (Array.isArray(lineStaffs.newEmployees) ? lineStaffs.newEmployees : [])
    .map((item) => text(item))
    .filter(Boolean)
  if (fromApi.length > 0) return fromApi
  return []
}

export function mapStaffQualificationLineStaffs(
  lineStaffs: RecordValue,
  envelope: RecordValue = {},
): PersonnelQualificationViewModel {
  const scope = asRecord(lineStaffs.scope)
  const personnel = asArray(lineStaffs.personnel)
  const lineCode = text(scope.sscode)
  const attendanceSummary = mapAttendanceSummary(lineStaffs)

  const keyCount = personnel.filter((person) => classifyStaff(person) === 'key').length
  const leaderIdentityCount = personnel.filter((person) => SHENFEN_ROLE[text(person.identityType)]).length
  const lineActualFallback = Math.max(0, personnel.length - leaderIdentityCount)
  const normalCountFallback = Math.max(0, personnel.length - keyCount)

  const lineAttendance = attendanceSummary
    ? buildAttendanceGauge(
        numberValue(attendanceSummary.lineRequired),
        numberValue(attendanceSummary.lineActual),
      )
    : buildAttendanceGauge(0, lineActualFallback)

  const keyPositionAttendance = attendanceSummary
    ? buildAttendanceGauge(
        numberValue(attendanceSummary.keyPositionRequired),
        numberValue(attendanceSummary.keyPositionActual),
      )
    : buildAttendanceGauge(0, keyCount)

  const normalPositionAttendance = attendanceSummary
    ? buildAttendanceGauge(
        numberValue(attendanceSummary.normalPositionRequired),
        numberValue(attendanceSummary.normalPositionActual),
      )
    : buildAttendanceGauge(0, normalCountFallback)

  // warmingText 已是完整文案，避免与旧 newEmployees 重复拼出「普通岗位新增」。
  const newPersonList = Array.isArray(lineStaffs.warmingText) ? [] : buildNewPersonList(lineStaffs)
  const internList = Array.isArray(lineStaffs.internKeyPersonnel)
    ? asArray(lineStaffs.internKeyPersonnel).map(row => ({ name: text(row.displayName), days: numberValue(row.workDays) ?? 0 }))
    : buildInternList(personnel)
  const mapDetail = (row: RecordValue, intern: boolean): PersonnelQualificationDetailItem => {
    const employeeId = personCode(row)
    return {
      name: text(row.displayName), employeeId, position: text(row.keyPosition),
      days: numberValue(row.workDays) ?? 0, tone: intern ? 'intern' : 'qualified', line: lineCode,
      certificateName: text(row.certificateName) || undefined,
      effectiveDate: formatCertificateDate(row.effectiveDate), expiryDate: formatCertificateDate(row.expiryDate),
      photoUrl: photoUrlFor(employeeId),
    }
  }
  const details = Array.isArray(lineStaffs.nonInternKeyPersonnel) && Array.isArray(lineStaffs.internKeyPersonnel)
    ? [...asArray(lineStaffs.nonInternKeyPersonnel).map(row => mapDetail(row, false)),
        ...asArray(lineStaffs.internKeyPersonnel).map(row => mapDetail(row, true))]
    : buildPersonnelDetails(personnel, lineCode)
  const warningLines = buildWarningLines(lineStaffs, newPersonList)

  return {
    generatedAt: text(envelope.generatedAt) || undefined,
    sourceUpdatedAt: text(lineStaffs.sourceUpdatedAt) || text(envelope.sourceUpdatedAt) || undefined,
    lineCode,
    personnelList: mapLeadershipCards(lineStaffs, personnel),
    lineAttendance,
    keyPositionAttendance,
    normalPositionAttendance,
    internList,
    newPersonList,
    warningLines,
    personnelDetails: details,
    multiPositionDetails: Array.isArray(lineStaffs.multiPositionPersonnel)
      ? asArray(lineStaffs.multiPositionPersonnel).map(row => mapDetail(row, false)) : undefined,
    dataSourceNote: attendanceSummary
      ? undefined
      : '人力需求与预警信息需后端 KBN-07 扩展快照；当前仅展示到岗人数与上岗证。',
  }
}

export function createEmptyPersonnelQualificationViewModel(): PersonnelQualificationViewModel {
  return {
    personnelList: emptyLeadershipCards(),
    lineAttendance: emptyGauge(),
    keyPositionAttendance: emptyGauge(),
    normalPositionAttendance: emptyGauge(),
    internList: [],
    newPersonList: [],
    warningLines: [],
    personnelDetails: [],
  }
}
