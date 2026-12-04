import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import type { AdminUser } from '../../admin'
import { portalEntries } from '@/config/portalEntries'
import { backendCodes } from '@/config/adminDashboardCodes'

export const directories = [
  { directoryId: 'dir_production', name: '生产监控', description: '生产看板' as string | null, sortNo: 10 },
  { directoryId: 'dir_quality', name: '质量管控', description: '质量看板' as string | null, sortNo: 20 },
  { directoryId: 'dir_equipment', name: '设备管理', description: '设备看板' as string | null, sortNo: 30 },
  { directoryId: 'dir_personnel', name: '人员管理', description: '人员出勤与资质看板' as string | null, sortNo: 40 },
]
// Mock 门户覆盖完整注册清单，默认全部上线；发布/下线仍与管理页共用同一份数据。
// 通用/HMI 中控共用一条后端目录记录，门户展开为两个入口。
const catalogEntries = portalEntries.filter((entry, index) =>
  portalEntries.findIndex((candidate) => backendCodes[candidate.code] === backendCodes[entry.code]) === index,
)
const priority = (code: string) => code === 'central_control' ? 0 : code === 'production_process_wip' ? 1 : 2
export const dashboards = [...catalogEntries].sort((a, b) => priority(a.code) - priority(b.code)).map((entry, index) => ({
  dashboardCode: backendCodes[entry.code]!,
  directoryId: (entry.code === 'zero_defect' || entry.icon === 'quality' ? 'dir_quality'
    : entry.icon === 'equipment' ? 'dir_equipment' : entry.icon === 'personnel' ? 'dir_personnel' : 'dir_production') as string | null,
  sortNo: (index + 1) * 10,
  displayName: null as string | null,
  note: entry.description as string | null,
  status: 'published' as 'draft' | 'published',
  updatedAt: new Date().toISOString(),
}))
const users: AdminUser[] = [
  { userId: '1', account: 'admin', displayName: '管理员', employmentStatus: 'active', accountType: 'personal' as const, localEnabled: true, accessState: 'ok' as const, expiresAt: null, lastLoginAt: new Date().toISOString(), roleNames: ['系统管理员'], roleIds: ['1'], dataPermission: { visibleDashboards: dashboards.length, configuredDashboards: 0 } },
  { userId: '2', account: '1001', displayName: '张三', employmentStatus: 'active', accountType: 'personal' as const, localEnabled: true, accessState: 'ok' as const, expiresAt: null, lastLoginAt: null, roleNames: ['产线主管'], roleIds: ['2'], dataPermission: { visibleDashboards: 2, configuredDashboards: 1 } },
  { userId: '3', account: 'iam1002', displayName: 'IAM 用户', employmentStatus: 'active', accountType: 'personal' as const, localEnabled: true, accessState: 'ok' as const, expiresAt: null, lastLoginAt: null, roleNames: ['产线主管'], roleIds: ['2'], iamSubjectId: 'iam-1002', dataPermission: { visibleDashboards: 2, configuredDashboards: 0 } },
]
const roles = [
  { roleId: '1', name: '系统管理员', description: '内置管理角色', permissionKeys: ['dashboard:view:all', 'admin:user:manage'], builtin: true, enabled: true, userCount: 1 },
  { roleId: '2', name: '产线主管', description: '负责产线日常管理', permissionKeys: ['dashboard:view:CONTROL_CENTER_GENERAL', 'dashboard:view:PRODUCTION_PROCESS_WIP'], builtin: false, enabled: true, userCount: 1 },
]
const grants: Record<string, { directories: any[]; systemPermissions: string[] }> = {
  '1': { directories: directories.map((dir) => ({ directoryId: dir.directoryId, view: true, edit: true, dashboards: dashboards.filter((board) => board.directoryId === dir.directoryId).map((board) => ({ dashboardCode: board.dashboardCode, view: true, create: board.dashboardCode === 'PRODUCTION_PROCESS_WIP', edit: board.dashboardCode === 'PRODUCTION_PROCESS_WIP' })) })), systemPermissions: ['admin:user:manage', 'dashboard:view:all'] },
  '2': { directories: [{ directoryId: 'dir_production', view: true, edit: false, dashboards: dashboards.filter((board) => board.directoryId === 'dir_production').map((board) => ({ dashboardCode: board.dashboardCode, view: ['CONTROL_CENTER_GENERAL', 'PRODUCTION_PROCESS_WIP'].includes(board.dashboardCode), create: false, edit: false })) }, ...directories.filter((dir) => dir.directoryId !== 'dir_production').map((dir) => ({ directoryId: dir.directoryId, view: false, edit: false, dashboards: dashboards.filter((board) => board.directoryId === dir.directoryId).map((board) => ({ dashboardCode: board.dashboardCode, view: false, create: false, edit: false })) }))], systemPermissions: [] },
}
const dataPermissions: Record<string, Record<string, any>> = { '2': { CONTROL_CENTER_GENERAL: { dimensions: [{ level: 'base', values: [{ code: 'hz', label: '惠州' }] }] } } }
const permissionPoints = [
  { key: 'dashboard:view:all', label: '全部看板（仅查看）', group: 'view' },
  ...dashboards.map((board) => ({ key: `dashboard:view:${board.dashboardCode}`, label: board.displayName ?? board.dashboardCode, group: 'view' as const })),
  { key: 'dashboard:create:PRODUCTION_PROCESS_WIP', label: '工序在制新增', group: 'create' as const },
  { key: 'dashboard:edit:PRODUCTION_PROCESS_WIP', label: '工序在制修改和删除', group: 'edit' as const },
  { key: 'admin:user:manage', label: '管理系统', group: 'admin' as const },
]
const scopeDimensions = { lastRefreshedAt: new Date().toISOString(), levels: [
  { level: 'base', label: '基地', options: [{ value: 'hz', label: '惠州' }, { value: 'nc', label: '南昌' }] },
  { level: 'department', label: '部门', options: [{ value: 'mfg', label: '制造部' }] },
  { level: 'workshop', label: '车间', options: [{ value: 'smt1', label: 'SMT一车间' }] },
  { level: 'processSection', label: '工序段', options: [{ value: 'smt', label: '贴片' }] },
  { level: 'line', label: '线体', options: [{ value: 'line_01', label: '1线' }] },
] }
function ok(data: unknown, status = 200): MockReply { return { status, data } }
function error(status: number, code: string, message: string): MockReply { return { status, data: { code, message, traceId: `mock-${Date.now()}`, timestamp: new Date().toISOString() } } }
function page<T>(items: T[], ctx: MockRequestContext): MockReply { const pageNo = Math.max(1, Number(ctx.query.get('page') || 1)); const size = Math.min(200, Math.max(1, Number(ctx.query.get('size') || 50))); const keyword = (ctx.query.get('keyword') || '').toLowerCase(); const filtered = keyword ? items.filter((item) => JSON.stringify(item).toLowerCase().includes(keyword)) : items; return ok({ items: filtered.slice((pageNo - 1) * size, pageNo * size), page: pageNo, size, total: filtered.length }) }
function userDetail(user: AdminUser) { const { dataPermission: _, ...detail } = user; return { ...detail, iamSubjectId: user.iamSubjectId ?? null, roleIds: [...(user.roleIds ?? [])], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } }

export function registerAdminMockHandlers(): void {
  registerMockHandler((ctx) => {
    const match = (pattern: RegExp) => pattern.exec(ctx.path)
    if (ctx.method === 'GET' && ctx.path === '/v1/directories') return ok([...directories].sort((a, b) => a.sortNo - b.sortNo).map(({ directoryId, name, sortNo }) => ({ directoryId, name, sortNo })))
    if (ctx.method === 'GET' && ctx.path === '/v1/dashboards') return ok(dashboards.filter((board) => board.status === 'published' && board.directoryId).map(({ dashboardCode, directoryId, sortNo, displayName }) => ({ dashboardCode, directoryId, sortNo, displayName })))
    if (ctx.method === 'GET' && ctx.path === '/v1/admin/users') return page(users, ctx)
    if (ctx.method === 'GET' && match(/^\/v1\/admin\/users\/([^/]+)$/)) { const user = users.find((item) => item.userId === match(/^\/v1\/admin\/users\/([^/]+)$/)![1]); return user ? ok(userDetail(user)) : error(404, 'RESOURCE_NOT_FOUND', '用户不存在') }
    if (ctx.method === 'POST' && ctx.path === '/v1/admin/users') { const body = ctx.body as any; if (!body?.account || !body?.displayName) return error(400, 'INVALID_REQUEST', '账号和姓名不能为空'); if (users.some((item) => item.account.toLowerCase() === String(body.account).trim().toLowerCase())) return error(409, 'RESOURCE_CONFLICT', '工号已存在'); const user = { userId: String(Date.now()), account: String(body.account).trim(), displayName: String(body.displayName).trim(), employmentStatus: 'active', accountType: body.accountType === 'shared' ? 'shared' as const : 'personal' as const, localEnabled: true, accessState: 'ok' as const, expiresAt: body.expiresAt ?? null, lastLoginAt: null, roleNames: roles.filter((role) => body.roleIds?.includes(role.roleId)).map((role) => role.name), roleIds: body.roleIds ?? [], dataPermission: { visibleDashboards: dashboards.length, configuredDashboards: 0 } }; users.push(user); return ok({ userId: user.userId }, 201) }
    const userMatch = match(/^\/v1\/admin\/users\/([^/]+)$/)
    if (ctx.method === 'PATCH' && userMatch) { const user = users.find((item) => item.userId === userMatch[1]); if (!user) return error(404, 'RESOURCE_NOT_FOUND', '用户不存在'); const body = ctx.body as any; if (body.roleIds) { user.roleIds = body.roleIds; user.roleNames = roles.filter((role) => body.roleIds.includes(role.roleId)).map((role) => role.name) } if ('expiresAt' in body) user.expiresAt = body.expiresAt; if ('localEnabled' in body) user.localEnabled = Boolean(body.localEnabled); return ok(userDetail(user)) }
    if (ctx.method === 'DELETE' && userMatch) { const index = users.findIndex((item) => item.userId === userMatch[1]); if (index < 0) return error(404, 'RESOURCE_NOT_FOUND', '用户不存在'); users.splice(index, 1); return { status: 204, data: null } }
    const unlockMatch = match(/^\/v1\/admin\/users\/([^/]+)\/unlock$/); if (ctx.method === 'POST' && unlockMatch) { const user = users.find((item) => item.userId === unlockMatch[1]); if (!user) return error(404, 'RESOURCE_NOT_FOUND', '用户不存在'); user.accessState = 'ok'; return ok(null) }
    if (ctx.method === 'GET' && ctx.path === '/v1/admin/roles') return ok(roles)
    const roleUsersMatch = match(/^\/v1\/admin\/roles\/([^/]+)\/users$/)
    const roleMatch = match(/^\/v1\/admin\/roles\/([^/]+)$/); const roleId = roleMatch?.[1] ?? roleUsersMatch?.[1]
    if (ctx.method === 'GET' && roleUsersMatch) return page(users.filter((user) => (user.roleIds ?? []).includes(roleUsersMatch[1])), ctx)
    if (ctx.method === 'GET' && roleId && !ctx.path.endsWith('/grants')) { const role = roles.find((item) => item.roleId === roleId); return role ? ok(role) : error(404, 'RESOURCE_NOT_FOUND', '角色不存在') }
    if (ctx.method === 'POST' && ctx.path === '/v1/admin/roles') { const body = ctx.body as any; if (!body?.name) return error(400, 'INVALID_REQUEST', '角色名称不能为空'); const role = { roleId: String(Date.now()), name: body.name, description: body.description ?? null, permissionKeys: [], builtin: false, enabled: true, userCount: 0 }; roles.push(role); grants[role.roleId] = { directories: directories.map((dir) => ({ directoryId: dir.directoryId, view: false, edit: false, dashboards: dashboards.filter((board) => board.directoryId === dir.directoryId).map((board) => ({ dashboardCode: board.dashboardCode, view: false, create: false, edit: false })) })), systemPermissions: [] }; return ok({ roleId: role.roleId }, 201) }
    if (ctx.method === 'PATCH' && roleId) { const role = roles.find((item) => item.roleId === roleId); if (!role) return error(404, 'RESOURCE_NOT_FOUND', '角色不存在'); Object.assign(role, ctx.body as object); return ok(null) }
    if (ctx.method === 'DELETE' && roleId) { const index = roles.findIndex((item) => item.roleId === roleId); if (index < 0) return error(404, 'RESOURCE_NOT_FOUND', '角色不存在'); roles.splice(index, 1); return { status: 204, data: null } }
    if (ctx.method === 'GET' && ctx.path === '/v1/admin/permission-points') return ok(permissionPoints)
    if (ctx.method === 'GET' && ctx.path === '/v1/admin/directories') return ok([...directories].sort((a, b) => a.sortNo - b.sortNo).map((directory) => ({ ...directory, dashboardCount: dashboards.filter((board) => board.directoryId === directory.directoryId).length })))
    if (ctx.method === 'POST' && ctx.path === '/v1/admin/directories') { const body = ctx.body as any; if (!body?.name?.trim()) return error(400, 'INVALID_REQUEST', '目录名称不能为空'); if (directories.some((directory) => directory.name.toLowerCase() === body.name.trim().toLowerCase())) return error(409, 'RESOURCE_CONFLICT', '目录名称已存在'); const directory = { directoryId: `dir_${Date.now().toString(16)}`, name: body.name.trim(), description: body.description ?? null, sortNo: (directories.length + 1) * 10 }; directories.push(directory); return ok({ directoryId: directory.directoryId }, 201) }
    if (ctx.method === 'PATCH' && ctx.path === '/v1/admin/directories/order') { const body = ctx.body as any; const ids = body?.orderedIds; if (!Array.isArray(ids) || ids.length !== directories.length || new Set(ids).size !== ids.length || ids.some((id: string) => !directories.some((directory) => directory.directoryId === id))) return error(400, 'INVALID_REQUEST', '目录排序必须包含当前全部目录且不能重复'); ids.forEach((id: string, index: number) => { const directory = directories.find((item) => item.directoryId === id); if (directory) directory.sortNo = (index + 1) * 10 }); return ok(null) }
    const directoryMatch = match(/^\/v1\/admin\/directories\/([^/]+)$/)
    if (ctx.method === 'PATCH' && directoryMatch) { const directory = directories.find((item) => item.directoryId === directoryMatch[1]); if (!directory) return error(404, 'RESOURCE_NOT_FOUND', '目录不存在'); const body = ctx.body as any; if (!body || typeof body !== 'object' || !Object.keys(body).length) return error(400, 'INVALID_REQUEST', '至少提供一个修改字段'); if (Object.keys(body).some((key) => !['name', 'description'].includes(key))) return error(400, 'INVALID_REQUEST', '请求包含不支持的字段'); if ('name' in body) { if (typeof body.name !== 'string' || !body.name.trim()) return error(400, 'INVALID_REQUEST', '目录名称不能为空'); const name = body.name.trim(); if (directories.some((item) => item.directoryId !== directory.directoryId && item.name.toLowerCase() === name.toLowerCase())) return error(409, 'RESOURCE_CONFLICT', '目录名称已存在'); directory.name = name } if ('description' in body) { if (body.description !== null && typeof body.description !== 'string') return error(400, 'INVALID_REQUEST', '描述必须是字符串或 null'); directory.description = body.description } return ok(null) }
    if (ctx.method === 'DELETE' && directoryMatch) { const directory = directories.find((item) => item.directoryId === directoryMatch[1]); if (!directory) return error(404, 'RESOURCE_NOT_FOUND', '目录不存在'); const count = dashboards.filter((board) => board.directoryId === directory.directoryId).length; if (count) return error(409, 'RESOURCE_CONFLICT', `目录仍包含 ${count} 个看板`); directories.splice(directories.indexOf(directory), 1); return { status: 204, data: null } }
    if (ctx.method === 'GET' && ctx.path === '/v1/admin/dashboards') return ok([...dashboards].sort((a, b) => a.sortNo - b.sortNo))
    if (ctx.method === 'PATCH' && ctx.path === '/v1/admin/dashboards/order') { const body = ctx.body as any; const codes = body?.orderedCodes; const siblings = dashboards.filter((board) => board.directoryId === (body?.directoryId ?? null)).sort((a, b) => a.sortNo - b.sortNo); if (!Array.isArray(codes) || codes.length !== siblings.length || new Set(codes).size !== codes.length || codes.some((code: string) => !siblings.some((board) => board.dashboardCode === code))) return error(400, 'INVALID_REQUEST', '目录内排序必须提交完整顺序'); codes.forEach((code: string, index: number) => { const board = siblings.find((item) => item.dashboardCode === code); if (board) board.sortNo = (index + 1) * 10 }); return ok(siblings) }
    const dashboardMatch = match(/^\/v1\/admin\/dashboards\/([^/]+)$/)
    if (ctx.method === 'GET' && dashboardMatch) { const dashboard = dashboards.find((item) => item.dashboardCode === decodeURIComponent(dashboardMatch[1])); if (!dashboard) return error(404, 'RESOURCE_NOT_FOUND', '看板不存在'); return ok({ ...dashboard, visibleUserCount: users.filter((user) => (user.roleIds ?? []).some((roleId) => grants[roleId]?.directories.some((dir) => dir.dashboards.some((entry: any) => entry.dashboardCode === dashboard.dashboardCode && entry.view)))).length, unconfiguredDataPermissionCount: 1 }) }
    if (ctx.method === 'PATCH' && dashboardMatch) { const dashboard = dashboards.find((item) => item.dashboardCode === decodeURIComponent(dashboardMatch[1])); if (!dashboard) return error(404, 'RESOURCE_NOT_FOUND', '看板不存在'); const body = ctx.body as any; if (!body || typeof body !== 'object' || !Object.keys(body).length) return error(400, 'INVALID_REQUEST', '至少提供一个修改字段'); if (Object.keys(body).some((key) => !['displayName', 'directoryId', 'note'].includes(key))) return error(400, 'INVALID_REQUEST', '请求包含不支持的字段'); if ('directoryId' in body && body.directoryId !== null && !directories.some((directory) => directory.directoryId === body.directoryId)) return error(400, 'INVALID_REQUEST', '目录不存在'); for (const key of ['displayName', 'note'] as const) if (key in body && body[key] !== null && typeof body[key] !== 'string') return error(400, 'INVALID_REQUEST', `${key} 必须是字符串或 null`); Object.assign(dashboard, body, { updatedAt: new Date().toISOString() }); return ok({ ...dashboard }) }
    const publishMatch = match(/^\/v1\/admin\/dashboards\/([^/]+)\/(publish|unpublish)$/)
    if (publishMatch) { const dashboard = dashboards.find((item) => item.dashboardCode === decodeURIComponent(publishMatch[1])); if (!dashboard) return error(404, 'RESOURCE_NOT_FOUND', '看板不存在'); if (publishMatch[2] === 'publish') { if (!dashboard.directoryId) return error(409, 'RESOURCE_CONFLICT', '未归属目录的看板不能上线'); if ((ctx.body as any)?.acknowledgeUnlimitedData !== true) return error(400, 'INVALID_REQUEST', '必须确认未配置数据权限的用户将看到全部数据'); dashboard.status = 'published' } else dashboard.status = 'draft'; return ok({ ...dashboard }) }
    if (ctx.method === 'POST' && ctx.path === '/v1/admin/dashboards/batch-directory') { const body = ctx.body as any; if (!Array.isArray(body?.codes) || !body.codes.length) return error(400, 'INVALID_REQUEST', 'codes 不能为空'); if (!directories.some((directory) => directory.directoryId === body.directoryId)) return error(400, 'INVALID_REQUEST', '目录不存在'); if (body.codes.some((code: string) => !dashboards.some((board) => board.dashboardCode === code))) return error(400, 'INVALID_REQUEST', 'codes 包含不存在的看板'); body.codes.forEach((code: string) => { const board = dashboards.find((item) => item.dashboardCode === code); if (board) board.directoryId = body.directoryId }); return ok(dashboards.filter((board) => body.codes.includes(board.dashboardCode))) }
    const grantsMatch = match(/^\/v1\/admin\/roles\/([^/]+)\/grants$/); if (grantsMatch) { if (ctx.method === 'GET') return ok(grants[grantsMatch[1]] ?? { directories: [], systemPermissions: [] }); if (ctx.method === 'PUT') { grants[grantsMatch[1]] = ctx.body as any; return ok(ctx.body) } }
    if (ctx.method === 'GET' && ctx.path === '/v1/admin/data-permissions/users') return page(users.filter((user) => !ctx.query.get('roleId') || (user.roleIds ?? []).includes(ctx.query.get('roleId')!)).map(({ userId, account, displayName, roleNames, dataPermission }) => ({ userId, account, displayName, roleNames, visibleDashboards: dataPermission.visibleDashboards, configuredDashboards: dataPermission.configuredDashboards })), ctx)
    const dataUserMatch = match(/^\/v1\/admin\/data-permissions\/([^/]+)$/); if (ctx.method === 'GET' && dataUserMatch) { const user = users.find((item) => item.userId === dataUserMatch[1]); if (!user) return error(404, 'RESOURCE_NOT_FOUND', '用户不存在'); return ok({ dashboards: dashboards.filter((board) => (user.roleIds ?? []).some((roleId) => grants[roleId]?.directories.some((dir) => dir.dashboards.some((entry: any) => entry.dashboardCode === board.dashboardCode && entry.view)))).map((board) => ({ ...board, configured: Boolean(dataPermissions[user.userId]?.[board.dashboardCode]), dimensions: dataPermissions[user.userId]?.[board.dashboardCode]?.dimensions ?? [] })) }) }
    const dataBoardMatch = match(/^\/v1\/admin\/data-permissions\/([^/]+)\/([^/]+)$/); if (dataBoardMatch) { const [, userId, dashboardCode] = dataBoardMatch; if (ctx.method === 'PUT') { dataPermissions[userId] ??= {}; dataPermissions[userId][dashboardCode] = ctx.body; const board = dashboards.find((item) => item.dashboardCode === dashboardCode); return ok({ dashboardCode, displayName: board?.displayName ?? null, directoryId: board?.directoryId ?? null, configured: true, dimensions: (ctx.body as any).dimensions }) } if (ctx.method === 'DELETE') { delete dataPermissions[userId]?.[dashboardCode]; return { status: 204, data: null } } }
    if (ctx.method === 'GET' && ctx.path === '/v1/admin/scope-dimensions') return ok(scopeDimensions)
    if (ctx.method === 'POST' && ctx.path === '/v1/admin/scope-dimensions/refresh') { scopeDimensions.lastRefreshedAt = new Date().toISOString(); return ok(scopeDimensions) }
    return undefined
  })
}
