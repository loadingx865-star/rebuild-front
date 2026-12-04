import { reactive } from 'vue'

export interface MenuItem {
  id: number
  name: string
  type: 'dir' | 'board'
  sort: number
  remark: string
  enabled: boolean
  entry?: boolean
  expanded?: boolean
  children?: MenuItem[]
}

export interface BoardPermission { view: boolean; edit?: boolean; create?: boolean; modify?: boolean }
export interface Role {
  id: string
  name: string
  desc: string
  enabled: boolean
  builtin?: boolean
  menuPerms: Record<number, BoardPermission>
  sysPerms: string[]
}
export type DataPerms = Record<string, Record<string, string[]>>
export interface AdminUser {
  id: number
  empNo: string
  name: string
  roleIds: string[]
  enabled: boolean
  source: 'iam' | 'local'
  dataPerms: DataPerms
}

const board = (id: number, name: string, sort: number, remark = '', entry = false): MenuItem => ({ id, name, sort, remark, entry, enabled: true, type: 'board' })
const dir = (id: number, name: string, sort: number, remark: string, children: MenuItem[], expanded = false): MenuItem => ({ id, name, sort, remark, children, expanded, enabled: true, type: 'dir' })

export const adminData = reactive({
  menu: [
    dir(1, '生产监控', 1, '生产进度、达成率相关看板', [
      board(101, '线体看板-通用', 1, '通用线体生产看板'), board(102, '线体看板-HMI', 2, 'HMI 端线体看板'),
      board(103, '零缺陷看板', 3, '零缺陷活动看板'), board(104, '中控看板', 4, '中控室大屏看板'),
      board(105, '中控看板-HMI', 5, 'HMI 端中控看板'), board(106, '生产工序WIP看板', 6, '工序在制查询'),
      board(107, '在制工单查询看板', 7, '工单在制明细', true), board(108, '在制工单查询看板-HMI', 8, 'HMI 端工单查询'),
    ], true),
    dir(2, '质量管控', 2, '质量检测与维修相关看板', [
      board(201, 'SMT扣料看板', 1), board(202, '板测制程段测试状态监控看板', 2),
      board(203, 'SMT主板维修看板', 3, '', true), board(204, 'SMT维修工单看板', 4, '', true),
    ]),
    dir(3, '设备管理', 3, '设备与保养相关看板', [
      board(301, '钢网状态看板', 1), dir(310, '贴片设备', 2, '贴片相关设备看板', [board(302, '贴片头-吸嘴看板', 1)], true),
      board(303, '设备保养看板', 3, '', true), board(304, 'Feeder保养预警看板', 4, '', true),
    ]),
    dir(4, '人员管理', 4, '人员出勤与资质相关看板', [
      board(401, '线体人员出勤看板', 1, '', true), board(402, '人员资质看板', 2, '', true),
    ]),
  ] as MenuItem[],
  roles: [
    { id: 'admin', name: '系统管理员', desc: '拥有系统全部权限（内置角色，权限不可修改）', enabled: true, builtin: true, menuPerms: {} as Record<number, BoardPermission>, sysPerms: ['catalog', 'users', 'permissions', 'system'] },
    { id: 'prod_manager', name: '产线主管', desc: '负责产线日常管理', enabled: true, menuPerms: { 104: { view: true }, 106: { view: true }, 107: { view: true, edit: true, create: true, modify: true } }, sysPerms: ['users'] },
    { id: 'workshop_leader', name: '车间班长', desc: '负责车间现场管理', enabled: true, menuPerms: { 101: { view: true }, 104: { view: true }, 107: { view: true, edit: true, create: true } }, sysPerms: [] },
  ] as Role[],
  users: [
    { id: 1, empNo: '1001', name: '张管理', roleIds: ['admin'], enabled: true, source: 'iam', dataPerms: { '中控看板': { 基地: ['惠州'] }, '零缺陷看板': { 车间: ['SMT一车间'] } } },
    { id: 3, empNo: '2001', name: '王主管', roleIds: ['prod_manager'], enabled: true, source: 'iam', dataPerms: { '中控看板': { 线体: ['23501'] } } },
    { id: 4, empNo: '2002', name: '赵主管', roleIds: ['prod_manager'], enabled: true, source: 'iam', dataPerms: {} },
    { id: 5, empNo: '2003', name: '孙主管', roleIds: ['prod_manager', 'workshop_leader'], enabled: false, source: 'iam', dataPerms: {} },
    { id: 8, empNo: '3001', name: '刘班长', roleIds: ['workshop_leader'], enabled: true, source: 'iam', dataPerms: {} },
    { id: 9, empNo: '3002', name: '陈班长', roleIds: ['workshop_leader'], enabled: true, source: 'iam', dataPerms: { '中控看板': { 车间: ['SMT一车间'] }, '零缺陷看板': { 基地: ['惠州'] }, 'SMT扣料看板': { 线体: ['23502'] } } },
    { id: 11, empNo: '3004', name: '黄班长', roleIds: ['workshop_leader'], enabled: false, source: 'iam', dataPerms: {} },
    { id: 13, empNo: 'kiosk-01', name: '公共展示账号 1', roleIds: ['workshop_leader'], enabled: true, source: 'local', dataPerms: {} },
    ...['郑海', '冯磊', '何静', '高远', '罗敏'].map((name, index) => ({ id: 14 + index, empNo: `400${index + 1}`, name, roleIds: [] as string[], enabled: index !== 2, source: 'local' as const, dataPerms: {} })),
  ] as AdminUser[],
})

adminData.roles[0]!.menuPerms = Object.fromEntries(allBoards().map(item => [item.id, { view: true, ...(item.entry ? { edit: true, create: true, modify: true } : {}) }]))

export function flattenMenu(items: MenuItem[] = adminData.menu): MenuItem[] {
  return items.flatMap(item => [item, ...flattenMenu(item.children || [])])
}
export function allBoards(): MenuItem[] { return flattenMenu().filter(item => item.type === 'board') }
export function allDirs(): MenuItem[] { return flattenMenu().filter(item => item.type === 'dir') }
export function boardCount(item: MenuItem): number { return item.type === 'board' ? 1 : (item.children || []).reduce((sum, child) => sum + boardCount(child), 0) }
export function roleNames(user: AdminUser): string[] { return adminData.roles.filter(role => user.roleIds.includes(role.id)).map(role => role.name) }
export function visibleBoards(user: AdminUser): MenuItem[] {
  const ids = new Set(user.roleIds.flatMap(id => Object.entries(adminData.roles.find(role => role.id === id)?.menuPerms || {}).filter(([, perm]) => perm.view).map(([key]) => Number(key))))
  return allBoards().filter(item => ids.has(item.id))
}
export const dataPermOptions: Record<string, string[]> = {
  基地: ['惠州', '南昌'], 部门: ['制造一部', '制造二部', '制造三部', '品质部'],
  车间: ['SMT一车间', 'SMT二车间', '组装车间'], 工序段: ['印刷', '贴片', 'AOI'], 线体: ['23501', '23502', '23503'],
}
export const boardDims: Record<string, string[]> = {
  '中控看板': ['基地', '部门', '车间', '工序段', '线体'], '线体看板-通用': ['基地', '车间', '线体'],
  '线体看板-HMI': ['基地', '车间', '线体'], '零缺陷看板': ['基地', '部门', '车间'],
  '中控看板-HMI': ['基地', '部门', '车间', '线体'], '生产工序WIP看板': ['车间', '工序段', '线体'],
  '在制工单查询看板': ['基地', '车间', '线体'], '在制工单查询看板-HMI': ['车间', '线体'],
  'SMT扣料看板': ['车间', '线体'], '板测制程段测试状态监控看板': ['车间', '工序段'],
  'SMT主板维修看板': ['车间', '工序段', '线体'], 'SMT维修工单看板': ['车间', '线体'],
  '钢网状态看板': ['基地', '车间'], '贴片头-吸嘴看板': ['车间', '线体'],
  '设备保养看板': ['基地', '车间'], 'Feeder保养预警看板': ['车间', '线体'],
  '线体人员出勤看板': ['基地', '部门', '线体'], '人员资质看板': ['基地', '部门'],
}
