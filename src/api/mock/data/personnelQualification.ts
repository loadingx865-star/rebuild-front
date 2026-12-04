/**
 * KBN-07 人员资质看板（ZERO_DEFECT_STAFF_QUALIFICATION）Mock 数据。
 *
 * 快照契约：`components.lineStaffs`（scope/personnel/attendanceSummary/
 * nonInternKeyPersonnel/internKeyPersonnel/multiPositionPersonnel），映射走生产代码
 * `mapStaffQualificationLineStaffs`。
 */

const ORG = {
  routeId: 'KBN07_HZ_SMT_24S04_DAY',
  sscode: '24S04',
} as const

const ROLES = ['组长', 'ME', 'IPQC', 'PE']

function hash(value: string): number {
  return [...value].reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) >>> 0, 29)
}

/** 12 名人员（含关键岗位 + 普通岗位）。 */
const PERSONNEL = Array.from({ length: 13 }, (_, index) => {
  const seed = hash(`person-${index}`)
  const isKey = index < 8
  const intern = index >= 9
  return {
    userCode: `DEMO-${String(1000 + index)}`,
    displayName: ['演示人员01', '演示人员02', '演示人员03', '演示人员04', '演示人员05', '演示人员06', '演示人员07', '演示人员08', '演示人员09', '演示人员10', '演示人员11', '演示人员12'][index],
    keyPosition: isKey ? ['贴片', '回流', 'AOI', 'SPI'][index % 4] : '组装',
    keyPositionFlag: isKey ? '1' : '0',
    identityType: ROLES[index % ROLES.length],
    workDays: 30 + (seed % 300),
    effectiveDate: '2025-06-01',
    expiryDate: index % 4 === 0 ? '2026-06-01' : '2027-06-01',
    certificates: isKey ? [{ certificateName: '贴片', certNo: `CERT-${seed % 9000}` }] : [],
    intern,
  }
})

function mockSourceUpdatedAt(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}+08:00`
}

/**
 * 班组关键角色卡片（原型左上 2×2：组长 / PE / ME / IPQC）。
 * 走映射的首选契约 `lineStaffs.leadership`，避免回退到 identityType 码位。
 */
const LEADERSHIP = [
  { role: '组长', displayName: '演示人员01', phone: '', userCode: 'DEMO-1000' },
  { role: 'PE', displayName: '演示人员02', phone: '', userCode: 'DEMO-1001' },
  { role: 'ME', displayName: '演示人员03', phone: '', userCode: 'DEMO-1002' },
  { role: 'IPQC', displayName: '演示人员04', phone: '', userCode: 'DEMO-1003' },
]

/**
 * 多岗位人员明细：同一人可有多条岗位记录（映射/组件按 姓名+工号 归并）。
 * 原型右下单卡片为「姓名 + 工号 + 1~2 段岗位生效/失效」形状。
 */
const MULTI_POSITION = [
  { ...PERSONNEL[0], keyPosition: '装配', effectiveDate: '2026-05-06 09:48:02', expiryDate: '2027-05-05 23:59:59' },
  { ...PERSONNEL[0], keyPosition: '手机外观', effectiveDate: '2026-03-11 13:39:07', expiryDate: '2027-03-10 23:59:59' },
  { ...PERSONNEL[2], keyPosition: '装配', effectiveDate: '2026-05-06 09:48:20', expiryDate: '2027-05-05 23:59:59' },
  { ...PERSONNEL[4], keyPosition: '操作员', effectiveDate: '2026-05-06 09:51:08', expiryDate: '2027-05-05 23:59:59' },
]

export const PERSONNEL_QUALIFICATION_MOCK_ROUTES = [
  { routeId: ORG.routeId, factoryCode: 'LCT_MESSMT', bigsscode: '惠州-制造-制造三部【二期】', segcode: 'SMT', sscode: ORG.sscode, shiftCode: 'DAY' },
]

export function buildPersonnelQualificationMockSnapshot(): Record<string, unknown> {
  return {
    sourceUpdatedAt: mockSourceUpdatedAt(),
    generatedAt: mockSourceUpdatedAt(),
    components: {
      lineStaffs: {
        scope: { sscode: ORG.sscode },
        sourceUpdatedAt: mockSourceUpdatedAt(),
        attendanceSummary: {
          lineRequired: 14,
          lineActual: 12,
          keyPositionRequired: 8,
          keyPositionActual: 8,
          normalPositionRequired: 6,
          normalPositionActual: 4,
        },
        leadership: LEADERSHIP,
        personnel: PERSONNEL,
        nonInternKeyPersonnel: PERSONNEL.filter((p) => p.keyPositionFlag === '1' && !p.intern),
        internKeyPersonnel: PERSONNEL.filter((p) => p.intern),
        multiPositionPersonnel: MULTI_POSITION,
        newEmployees: ['演示人员09', '演示人员10', '演示人员11'],
        warnings: [],
        replacedEmployees: [],
      },
    },
  }
}
