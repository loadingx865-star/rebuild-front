<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  IconArrowLeft, IconChevronDown, IconChevronRight, IconCircleCheck, IconDatabase,
  IconDeviceFloppy, IconFolder, IconLayoutDashboard, IconLock, IconPlus, IconRefresh,
  IconSearch, IconSettings, IconShieldCheck, IconSwitch3, IconUsers,
} from '@tabler/icons-vue'

type AdminSection = 'catalog' | 'users' | 'permissions' | 'system'
type UserSource = 'all' | 'iam' | 'local'

const props = defineProps<{ fixedSection?: AdminSection }>()
const router = useRouter()
const route = useRoute()

const sections: { id: AdminSection; label: string; description: string }[] = [
  { id: 'catalog', label: '目录管理', description: '维护看板目录结构：可新增、修改、删除目录，并调整目录内看板的名称、排序、启停与归属。' },
  { id: 'users', label: '用户管理', description: '用户信息由 IAM 同步；用户页签维护用户角色与启停，角色页签查看角色下的用户。' },
  { id: 'permissions', label: '权限管理', description: '目录权限按角色维护可访问的看板范围；数据权限按人限定其在可见看板内的数据范围。' },
  { id: 'system', label: '系统管理', description: '配置单点登录与会话策略，并查看 IAM 账号同步状态。' },
]
const section = computed<AdminSection>(() => {
  if (props.fixedSection) return props.fixedSection
  const value = route.query.section
  return sections.some((item) => item.id === value) ? value as AdminSection : 'catalog'
})

const catalog = ref<any[]>([
  {
    id: 1, name: '生产监控', note: '生产进度、达成率相关看板', sort: 1, enabled: true, expanded: true, children: [
      { id: 101, name: '线体看板-通用', note: '通用线体生产看板', enabled: true, type: 'board' }, { id: 102, name: '线体看板-HMI', note: 'HMI 端线体生产看板', enabled: true, type: 'board' },
      { id: 103, name: '零缺陷看板', note: '零缺陷活动看板', enabled: true, type: 'board' }, { id: 104, name: '中控看板', note: '中控室大屏看板', enabled: true, type: 'board' },
      { id: 105, name: '中控看板-HMI', note: 'HMI 端中控看板', enabled: true, type: 'board' }, { id: 106, name: '生产工序WIP看板', note: '工序在制查询', enabled: true, type: 'board' },
      { id: 107, name: '在制工单查询看板', note: '工单在制明细', enabled: true, type: 'board' }, { id: 108, name: '在制工单查询看板-HMI', note: 'HMI 端工单查询', enabled: true, type: 'board' },
    ]
  },
  {
    id: 2, name: '质量管控', note: '质量检测与维修相关看板', sort: 2, enabled: true, expanded: false, children: [
      { id: 201, name: 'SMT扣料看板', note: '', enabled: true, type: 'board' }, { id: 202, name: '板测制程段测试状态监控看板', note: '', enabled: true, type: 'board' },
      { id: 203, name: 'SMT主板维修看板', note: '', enabled: true, type: 'board' }, { id: 204, name: 'SMT维修工单看板', note: '', enabled: true, type: 'board' },
    ]
  },
  {
    id: 3, name: '设备管理', note: '设备与保养相关看板', sort: 3, enabled: true, expanded: false, children: [
      { id: 301, name: '钢网状态看板', note: '', enabled: true, type: 'board' },
      { id: 310, name: '贴片设备', note: '贴片相关设备看板', enabled: true, expanded: true, type: 'dir', children: [{ id: 302, name: '贴片头-吸嘴看板', note: '', enabled: true, type: 'board' }] },
      { id: 303, name: '设备保养看板', note: '', enabled: true, type: 'board' }, { id: 304, name: 'Feeder保养预警看板', note: '', enabled: true, type: 'board' },
    ]
  },
  {
    id: 4, name: '人员管理', note: '人员出勤与资质相关看板', sort: 4, enabled: true, expanded: false, children: [
      { id: 401, name: '线体人员出勤看板', note: '', enabled: true, type: 'board' }, { id: 402, name: '人员资质看板', note: '', enabled: true, type: 'board' },
    ]
  },
])
const users = ref([
  { id: 1, empNo: '1001', name: '张管理', role: '系统管理员', roleIds: ['admin'], enabled: true, type: 'IAM 同步', dataPerms: 2 },
  { id: 3, empNo: '2001', name: '王主管', role: '产线主管', roleIds: ['prod_manager'], enabled: true, type: 'IAM 同步', dataPerms: 1 },
  { id: 4, empNo: '2002', name: '赵主管', role: '产线主管', roleIds: ['prod_manager'], enabled: true, type: 'IAM 同步', dataPerms: 0 },
  { id: 5, empNo: '2003', name: '孙主管', role: '产线主管、车间班长', roleIds: ['prod_manager', 'workshop_leader'], enabled: false, type: 'IAM 同步', dataPerms: 0 },
  { id: 8, empNo: '3001', name: '刘班长', role: '车间班长', roleIds: ['workshop_leader'], enabled: true, type: 'IAM 同步', dataPerms: 0 },
  { id: 9, empNo: '3002', name: '陈班长', role: '车间班长', roleIds: ['workshop_leader'], enabled: true, type: 'IAM 同步', dataPerms: 3 },
  { id: 11, empNo: '3004', name: '黄班长', role: '车间班长', roleIds: ['workshop_leader'], enabled: false, type: 'IAM 同步', dataPerms: 0 },
  { id: 13, empNo: 'kiosk-01', name: '公共展示账号 1', role: '车间班长', roleIds: ['workshop_leader'], enabled: true, type: '本地账号', dataPerms: 0 },
  { id: 14, empNo: '4001', name: '郑海', role: '未分配', roleIds: [], enabled: true, type: '本地账号', dataPerms: 0 },
  { id: 15, empNo: '4002', name: '冯磊', role: '未分配', roleIds: [], enabled: true, type: '本地账号', dataPerms: 0 },
  { id: 16, empNo: '4003', name: '何静', role: '未分配', roleIds: [], enabled: false, type: '本地账号', dataPerms: 0 },
  { id: 17, empNo: '4004', name: '高远', role: '未分配', roleIds: [], enabled: true, type: '本地账号', dataPerms: 0 },
  { id: 18, empNo: '4005', name: '罗敏', role: '未分配', roleIds: [], enabled: true, type: '本地账号', dataPerms: 0 },
])
const roles = ref([
  { name: '系统管理员', description: '拥有系统全部权限（内置角色，权限不可修改）', users: 1, enabled: true, boards: 18 },
  { name: '产线主管', description: '负责产线日常管理', users: 3, enabled: true, boards: 3 },
  { name: '车间班长', description: '负责车间现场管理', users: 5, enabled: true, boards: 3 },
])

const selectedRole = ref('系统管理员')
const roleSearch = ref('')
const roleMemberSearch = ref('')
const userSearch = ref('')
const catalogSearch = ref('')
const userTab = ref<'users' | 'roles'>('users')
const userSource = ref<UserSource>('all')
const permissionTab = ref<'catalog' | 'data'>('catalog')
const permissionUserId = ref(1)
const permissionBoard = ref('中控看板')
const permissionRole = ref('all')
const sessionMinutes = ref(120)
const genericExempt = ref(true)
const ssoEnabled = ref(true)
const toast = ref('')
const permissionBoardsByRole: Record<string, number[]> = { '系统管理员': [], '产线主管': [104, 106, 107], '车间班长': [101, 104, 107] }
const permissionExpanded = ref<Record<number, boolean>>({ 1: true, 2: true, 3: true, 4: true, 310: true })
const dataPermOptions: Record<string, string[]> = { 基地: ['惠州', '南昌'], 部门: ['制造一部', '制造二部', '制造三部', '品质部'], 车间: ['SMT一车间', 'SMT二车间', '组装车间'], 工序段: ['印刷', '贴片', 'AOI'], 线体: ['23501', '23502', '23503'] }
const boardDimensions: Record<string, string[]> = { '中控看板': ['基地', '部门', '车间', '工序段', '线体'], '线体看板-通用': ['基地', '车间', '线体'], '线体看板-HMI': ['基地', '车间', '线体'], '零缺陷看板': ['基地', '部门', '车间'], '生产工序WIP看板': ['车间', '工序段', '线体'], 'SMT扣料看板': ['车间', '线体'], '板测制程段测试状态监控看板': ['车间', '工序段'], 'SMT主板维修看板': ['车间', '工序段', '线体'], 'SMT维修工单看板': ['车间', '线体'], '钢网状态看板': ['基地', '车间'], '贴片头-吸嘴看板': ['车间', '线体'], '设备保养看板': ['基地', '车间'], 'Feeder保养预警看板': ['车间', '线体'], '线体人员出勤看板': ['基地', '部门', '线体'], '人员资质看板': ['基地', '部门'] }

const filteredUsers = computed(() => users.value.filter((user) => {
  const q = userSearch.value.trim().toLowerCase()
  const sourceMatches = userSource.value === 'all' || (userSource.value === 'iam' ? user.type === 'IAM 同步' : user.type === '本地账号')
  const roleMatches = permissionRole.value === 'all' || user.role === permissionRole.value
  return sourceMatches && roleMatches && (!q || `${user.empNo} ${user.name}`.toLowerCase().includes(q))
}))
const filteredRoles = computed(() => roles.value.filter((role) => !roleSearch.value.trim() || role.name.includes(roleSearch.value.trim())))
const activeRole = computed(() => roles.value.find((role) => role.name === selectedRole.value) ?? roles.value[0])
const roleMembers = computed(() => users.value.filter((user) => (user.roleIds || []).some((id) => ({ admin: '系统管理员', prod_manager: '产线主管', workshop_leader: '车间班长' }[id] === selectedRole.value))))
const filteredRoleMembers = computed(() => roleMembers.value.filter((user) => !roleMemberSearch.value.trim() || `${user.empNo} ${user.name}`.toLowerCase().includes(roleMemberSearch.value.trim().toLowerCase())))
const permissionUsers = computed(() => filteredUsers.value)
const selectedPermissionUser = computed(() => users.value.find((user) => user.id === permissionUserId.value))
const allPermissionBoards = computed(() => {
  const result: any[] = []
  const visit = (items: any[], group: string): void => items.forEach((item) => item.type === 'board' ? result.push({ ...item, group }) : visit(item.children || [], group))
  catalog.value.forEach((item) => visit(item.children || [], item.name))
  return result
})
const visibleBoardsForUser = (user: any): any[] => {
  if (!user) return []
  const allowed = user.roleIds?.includes('admin') ? allPermissionBoards.value.map((board) => board.id) : (user.roleIds || []).flatMap((role: string) => permissionBoardsByRole[role === 'prod_manager' ? '产线主管' : '车间班长'] || [])
  return allPermissionBoards.value.filter((board) => allowed.includes(board.id))
}
const selectedBoardConfig = computed(() => { const board = allPermissionBoards.value.find((item) => item.name === permissionBoard.value); return board ? { ...board, dims: boardDimensions[board.name] || Object.keys(dataPermOptions) } : null })
const visibleBoardGroups = computed(() => { const grouped = new Map<string, any[]>(); visibleBoardsForUser(selectedPermissionUser.value).forEach((board) => grouped.set(board.group, [...(grouped.get(board.group) || []), board])); return [...grouped.entries()].map(([name, boards]) => ({ name, boards })) })
const permissionCatalogGroups = computed(() => {
  const q = catalogSearch.value.trim().toLowerCase()
  const groups: any[] = []
  const add = (dir: any, parent = false): void => {
    const boards = (dir.children || []).filter((item: any) => item.type === 'board' && (!q || dir.name.toLowerCase().includes(q) || item.name.toLowerCase().includes(q)))
    const nested = (dir.children || []).filter((item: any) => item.type === 'dir').forEach((item: any) => add(item, true))
    void nested
    const nestedBoards = (dir.children || []).filter((item: any) => item.type === 'dir').flatMap((item: any) => item.children || []).filter((item: any) => item.type === 'board')
    const all = [...boards, ...(parent ? nestedBoards : [])]
    if (all.length || !q) { const selected = all.filter((board: any) => canViewBoard(board.id)).length; groups.push({ ...dir, parent, boards: all, total: all.length, selected, expanded: permissionExpanded.value[dir.id] ?? true }) }
  }
  catalog.value.forEach((item) => { add(item); (item.children || []).filter((child: any) => child.type === 'dir').forEach((child: any) => add(child, true)) })
  return groups
})
function canViewBoard(id: number): boolean { return activeRole.value?.name === '系统管理员' || (permissionBoardsByRole[activeRole.value?.name || ''] || []).includes(id) }
function canEditBoard(id: number): boolean { return canViewBoard(id) && [107, 203, 204, 303, 304, 401, 402].includes(id) }
function canCreateBoard(id: number): boolean { return canEditBoard(id) }
function canModifyBoard(id: number): boolean { return canEditBoard(id) }
function togglePermissionGroup(group: any, checked: boolean): void { if (activeRole.value?.name === '系统管理员') return; permissionBoardsByRole[activeRole.value?.name || ''] = checked ? [...new Set([...(permissionBoardsByRole[activeRole.value?.name || ''] || []), ...group.boards.map((board: any) => board.id)])] : (permissionBoardsByRole[activeRole.value?.name || ''] || []).filter((id) => !group.boards.some((board: any) => board.id === id)); notify('目录权限变更已暂存') }
function toggleBoardPermission(id: number, field: string, checked: boolean): void { if (activeRole.value?.name === '系统管理员') return; const key = activeRole.value?.name || ''; const list = permissionBoardsByRole[key] || []; if (checked && !list.includes(id)) list.push(id); if (!checked && field === 'view') permissionBoardsByRole[key] = list.filter((item) => item !== id); notify('看板权限变更已暂存') }
const selectedUser = computed(() => users.value.find((user) => user.id === permissionUserId.value))
const totalBoards = computed(() => {
  const count = (items: any[]): number => items.reduce((sum, item) => sum + (item.type === 'board' ? 1 : count(item.children || [])), 0)
  return count(catalog.value)
})
const filteredCatalog = computed(() => catalog.value)

function goSection(id: AdminSection): void { void router.push(`/admin/${id}`) }
function notify(message: string): void {
  toast.value = message
  window.setTimeout(() => { if (toast.value === message) toast.value = '' }, 2400)
}
function findCatalogItem(id: number, items: any[] = catalog.value): any { for (const item of items) { if (item.id === id) return item; const found = findCatalogItem(id, item.children || []); if (found) return found } return null }
function toggleCatalog(id: number): void { const item = findCatalogItem(id); if (item) item.enabled = !item.enabled }
function toggleExpanded(id: number): void { const item = findCatalogItem(id); if (item) item.expanded = !item.expanded }
function toggleUser(id: number): void { const user = users.value.find((entry) => entry.id === id); if (user) user.enabled = !user.enabled }
function toggleRole(name: string): void { const role = roles.value.find((entry) => entry.name === name); if (role) role.enabled = !role.enabled }
function setRole(name: string): void { selectedRole.value = name; notify(`已选择${name}`) }
</script>

<template>
  <div class="admin-shell">
    <header class="admin-topbar">
      <div class="admin-brand"><button class="icon-button" title="返回看板目录" aria-label="返回看板目录"
          @click="router.push('/dashboards')">
          <IconArrowLeft :size="18" />
        </button><img src="/brand-mark.svg" alt="MANUFACTURING OPS" /><span class="brand-divider" /><span>制造运营看板</span></div>
      <div class="admin-account"><span class="account-avatar">张</span><span>张伟</span><span
          class="account-role">系统管理员</span></div>
    </header>
    <div class="admin-body">
      <aside class="admin-sidebar">
        <div class="sidebar-heading">
          <IconSettings :size="17" /><span>系统管理</span>
        </div>
        <button class="back-dashboard" @click="router.push('/dashboards')">
          <IconLayoutDashboard :size="16" /><span>返回看板目录</span>
        </button>
        <div class="sidebar-rule" />
        <nav aria-label="管理后台导航"><button v-for="item in sections" :key="item.id" class="side-item"
            :class="{ active: section === item.id }" @click="goSection(item.id)">
            <IconFolder v-if="item.id === 'catalog'" :size="17" />
            <IconUsers v-else-if="item.id === 'users'" :size="17" />
            <IconShieldCheck v-else-if="item.id === 'permissions'" :size="17" />
            <IconSettings v-else :size="17" /><span>{{ item.label }}</span>
            <IconChevronRight class="side-arrow" :size="15" />
          </button></nav>
        <div class="sidebar-foot"><span class="online-dot" />接口待接入 · 当前为演示数据</div>
      </aside>

      <main class="admin-main">
        <div class="page-heading">
          <div>
            <h1>{{sections.find((item) => item.id === section)?.label}}</h1>
            <p>{{sections.find((item) => item.id === section)?.description}}</p>
          </div><span class="mock-badge">演示数据</span>
        </div>

        <section v-if="section === 'catalog'" class="page-content">
          <div class="action-bar"><span><strong>{{ catalog.length }}</strong> 个目录 · <strong>{{ totalBoards }}</strong>
              张看板</span>
            <div class="toolbar-actions"><label class="search-field">
                <IconSearch :size="15" /><input v-model="catalogSearch" placeholder="搜索目录或看板…" />
              </label><button class="button primary" @click="notify('目录创建功能将在接口接入后开放')">
                <IconPlus :size="15" />新增目录
              </button></div>
          </div>
          <div class="data-table catalog-table">
            <div class="table-head"><span>名称</span><span>排序</span><span>备注</span><span>状态</span><span>操作</span></div>
            <div v-for="item in filteredCatalog" :key="item.id">
              <div class="table-row folder-row"><button class="tree-toggle" :aria-label="item.expanded ? '折叠' : '展开'"
                  @click="toggleExpanded(item.id)">
                  <IconChevronDown v-if="item.expanded" :size="17" />
                  <IconChevronRight v-else :size="17" />
                </button><span class="name-cell"><span class="folder-icon">
                    <IconFolder :size="17" />
                  </span><span><strong>{{ item.name }}</strong><small>{{ item.children.length }}
                      个子项</small></span></span><span class="muted">{{ item.sort }}</span><span class="muted">{{
                  item.note }}</span><span><button class="switch" :class="{ on: item.enabled }"
                    :aria-label="item.enabled ? '停用目录' : '启用目录'"
                    @click="toggleCatalog(item.id)"><span /></button></span><span class="row-actions"><button
                    @click="notify(`已打开${item.name}编辑`)">修改</button><button
                    @click="notify('目录移动功能将在接口接入后开放')">移动</button><button
                    @click="notify('目录删除功能将在接口接入后开放')">删除</button></span></div><template v-if="item.expanded"><template
                  v-for="child in item.children" :key="child.id">
                  <div v-if="child.type === 'dir'" class="table-row folder-row nested-row"><button class="tree-toggle"
                      :aria-label="child.expanded ? '折叠' : '展开'" @click="toggleExpanded(child.id)">
                      <IconChevronDown v-if="child.expanded" :size="17" />
                      <IconChevronRight v-else :size="17" />
                    </button><span class="name-cell indent-1"><span class="folder-icon">
                        <IconFolder :size="17" />
                      </span><span><strong>{{ child.name }}</strong><small>{{ child.children.length }}
                          个看板</small></span></span><span class="muted">—</span><span class="muted">{{ child.note
                      }}</span><span><button class="switch" :class="{ on: child.enabled }"
                        @click="toggleCatalog(child.id)"><span /></button></span><span class="row-actions"><button
                        @click="notify('目录修改功能将在接口接入后开放')">修改</button><button
                        @click="notify('目录删除功能将在接口接入后开放')">删除</button></span></div>
                  <div v-if="child.type === 'dir' && child.expanded" v-for="board in child.children" :key="board.id"
                    class="table-row board-row nested-row"><span class="board-indent" /><span class="board-name">
                      <IconLayoutDashboard :size="15" />{{ board.name }}
                    </span><span class="muted">—</span><span class="muted">{{ board.note || '看板配置' }}</span><span
                      class="status-text"><span class="status-dot" />启用</span><span class="row-actions"><button
                        @click="notify(`已打开${board.name}配置`)">修改</button><button
                        @click="notify('看板移动功能将在接口接入后开放')">移动</button></span></div>
                  <div v-else class="table-row board-row"><span class="board-indent" /><span class="board-name">
                      <IconLayoutDashboard :size="15" />{{ child.name }}
                    </span><span class="muted">—</span><span class="muted">{{ child.note || '看板配置' }}</span><span
                      class="status-text"><span class="status-dot" />启用</span><span class="row-actions"><button
                        @click="notify(`已打开${child.name}配置`)">修改</button><button
                        @click="notify('看板移动功能将在接口接入后开放')">移动</button></span></div>
                </template></template>
            </div>
          </div>
        </section>

        <section v-else-if="section === 'users'" class="page-content">
          <div class="sub-tabs"><button :class="{ active: userTab === 'users' }"
              @click="userTab = 'users'">用户</button><button :class="{ active: userTab === 'roles' }"
              @click="userTab = 'roles'">角色</button></div>
          <div v-if="userTab === 'users'" class="master-detail">
            <aside class="master-list">
              <div class="list-title">用户来源 <span>{{ users.length }}</span></div><button
                v-for="source in [{ id: 'all', label: '全部用户', count: users.length }, { id: 'iam', label: 'IAM 同步', count: users.filter((item) => item.type === 'IAM 同步').length }, { id: 'local', label: '本地账号', count: users.filter((item) => item.type === '本地账号').length }]"
                :key="source.id" class="list-option" :class="{ active: userSource === source.id }"
                @click="userSource = source.id as UserSource">
                <IconUsers :size="15" /><span>{{ source.label }}</span><strong>{{ source.count }}</strong>
              </button>
            </aside>
            <div class="detail-panel">
              <div class="panel-toolbar"><span>共 {{ filteredUsers.length }} 人</span>
                <div class="toolbar-actions"><label class="search-field">
                    <IconSearch :size="15" /><input v-model="userSearch" placeholder="搜索工号或姓名" />
                  </label><button class="button primary" @click="notify('新增用户功能将在接口接入后开放')">
                    <IconPlus :size="15" />新增用户
                  </button></div>
              </div>
              <div class="data-table user-table">
                <div class="table-head">
                  <span>工号</span><span>姓名</span><span>角色</span><span>来源</span><span>状态</span><span>数据权限</span><span>操作</span>
                </div>
                <div v-for="user in filteredUsers" :key="user.id" class="table-row"><span class="muted">{{ user.empNo
                    }}</span><span><strong>{{ user.name }}</strong></span><span class="role-label">{{ user.role
                    }}</span><span>{{ user.type }}</span><span><button class="switch" :class="{ on: user.enabled }"
                      @click="toggleUser(user.id)"><span /></button></span><span>{{ user.dataPerms ? `已分配
                    ${user.dataPerms} 块看板`
                    : '未分配' }}</span><span class="row-actions"><button
                      @click="notify(user.type === 'IAM 同步' ? 'IAM 同步账号不可编辑' : `已打开${user.name}编辑`)">编辑</button><button
                      @click="notify(user.type === 'IAM 同步' ? 'IAM 同步账号不可删除' : '删除功能将在接口接入后开放')">删除</button></span>
                </div>
                <div v-if="!filteredUsers.length" class="empty-state">没有匹配的用户</div>
              </div>
              <p class="table-note">账号状态只有“启用 / 禁用”；IAM 同步账号不可编辑、不可删除，本地账号可编辑可删除。</p>
            </div>
          </div>
          <div v-else class="role-management">
            <div class="panel-toolbar"><span>左侧选择角色，右侧展示该角色下的用户（只读）</span>
              <div class="toolbar-actions"><label class="search-field">
                  <IconSearch :size="15" /><input v-model="roleSearch" placeholder="搜索角色" />
                </label><button class="button primary" @click="notify('新增角色功能将在接口接入后开放')">
                  <IconPlus :size="15" />新增角色
                </button></div>
            </div>
            <div class="role-info-bar">
              <div><strong>{{ activeRole?.name }}</strong><small>{{ activeRole?.description }}</small></div>
              <div class="row-actions"><button @click="notify('编辑角色将在接口接入后开放')">编辑角色</button><button
                  @click="notify('删除角色将在接口接入后开放')">删除角色</button></div>
            </div>
            <div class="master-detail role-detail-layout">
              <aside class="master-list">
                <div class="list-title">角色 <span>{{ filteredRoles.length }}</span></div><button
                  v-for="role in filteredRoles" :key="role.name" class="list-option role-option"
                  :class="{ active: selectedRole === role.name }" @click="setRole(role.name)"><span><strong>{{ role.name
                      }}</strong><small>{{ role.users }}
                      人</small></span></button>
              </aside>
              <div class="detail-panel">
                <div class="panel-toolbar"><span>该角色下共 {{ roleMembers.length }} 人</span><label class="search-field">
                    <IconSearch :size="15" /><input v-model="roleMemberSearch" placeholder="搜索工号或姓名…" />
                  </label></div>
                <div class="data-table role-user-table">
                  <div class="table-head"><span>工号</span><span>姓名</span><span>角色</span><span>状态</span><span>数据权限</span>
                  </div>
                  <div v-for="user in filteredRoleMembers" :key="user.id" class="table-row"><span>{{ user.empNo
                      }}</span><strong>{{ user.name }}</strong><span>{{ user.role }}</span><span class="status-pill"
                      :class="user.enabled ? 'good' : 'off'">{{ user.enabled ? '启用' : '禁用' }}</span><span>{{
                        user.dataPerms ?
                      `已分配 ${user.dataPerms} 块看板` : '未分配' }}</span></div>
                  <div v-if="!filteredRoleMembers.length" class="empty-state">该角色下暂无用户</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section v-else-if="section === 'permissions'" class="page-content permission-page-new">
          <div class="sub-tabs"><button :class="{ active: permissionTab === 'catalog' }"
              @click="permissionTab = 'catalog'">目录权限</button><button :class="{ active: permissionTab === 'data' }"
              @click="permissionTab = 'data'">数据权限</button></div>
          <div v-if="permissionTab === 'catalog'" class="permission-workspace">
            <aside class="permission-role-list">
              <div class="list-title">角色 <span>{{ filteredRoles.length }}</span></div><label
                class="search-field compact">
                <IconSearch :size="15" /><input v-model="roleSearch" placeholder="搜索角色" />
              </label><button v-for="role in filteredRoles" :key="role.name" class="permission-role-option"
                :class="{ active: selectedRole === role.name }" @click="selectedRole = role.name"><span><strong>{{
                    role.name
                    }}</strong><small>{{ role.name === '系统管理员' ? '内置角色' : `${role.users} 人` }}</small></span><span
                  class="role-selected-count">已选 {{ role.boards }}/{{ totalBoards }}</span></button>
            </aside>
            <div class="permission-catalog-detail"><template v-if="activeRole">
                <div class="permission-detail-header">
                  <div>
                    <h2>{{ activeRole.name }}<span v-if="activeRole.name === '系统管理员'" class="builtin-tag">内置角色</span>
                    </h2>
                    <p>勾选目录即批量勾选其下全部看板；“查看”与“编辑”分开授权 · 已选 {{ activeRole.boards }}/{{ totalBoards }} 块看板<span
                        v-if="activeRole.name === '系统管理员'"> · 内置角色权限不可修改</span></p>
                  </div><label class="search-field permission-search">
                    <IconSearch :size="15" /><input v-model="catalogSearch" placeholder="搜索目录或看板" />
                  </label>
                </div>
                <section class="system-permission-group">
                  <header><strong>系统权限</strong><span>已开 {{ activeRole.name === '系统管理员' ? 4 : activeRole.name === '产线主管'
                      ? 1 : 0 }}/4</span></header>
                  <div class="system-permission-items"><label v-for="page in sections" :key="page.id"
                      :class="{ checked: activeRole.name === '系统管理员' || (activeRole.name === '产线主管' && page.id === 'users') }"><input
                        type="checkbox"
                        :checked="activeRole.name === '系统管理员' || (activeRole.name === '产线主管' && page.id === 'users')"
                        :disabled="activeRole.name === '系统管理员'" @change="notify('系统权限变更已暂存')" /><span>{{ page.label
                        }}</span></label></div><small>能否进入管理系统，与目录勾选无关。</small>
                </section>
                <section v-for="group in permissionCatalogGroups" :key="group.id" class="catalog-permission-group"
                  :class="{ nested: group.parent }">
                  <header><button class="group-caret" @click="group.expanded = !group.expanded">{{ group.expanded ? '▼'
                      : '▶' }}</button><input type="checkbox" :checked="group.selected === group.total"
                      :disabled="activeRole.name === '系统管理员'"
                      @change="togglePermissionGroup(group, ($event.target as HTMLInputElement).checked)" /><strong>{{
                        group.parent ? `└ ${group.name}` : group.name }}</strong><span
                      :class="{ has: group.selected > 0 }">已选 {{ group.selected }}/{{ group.total }}</span></header>
                  <div v-if="group.expanded" class="permission-matrix">
                    <div class="matrix-row matrix-head">
                      <span>看板</span><span>查看</span><span>编辑</span><span>新增</span><span>修改删除</span></div>
                    <div v-for="board in group.boards" :key="board.id" class="matrix-row"><span>{{ board.name
                        }}</span><label><input type="checkbox" :checked="canViewBoard(board.id)"
                          :disabled="activeRole.name === '系统管理员'"
                          @change="toggleBoardPermission(board.id, 'view', ($event.target as HTMLInputElement).checked)" /></label><label><input
                          v-if="board.entry" type="checkbox" :checked="canEditBoard(board.id)"
                          :disabled="activeRole.name === '系统管理员'"
                          @change="toggleBoardPermission(board.id, 'edit', ($event.target as HTMLInputElement).checked)" /><span
                          v-else>—</span></label><label><input v-if="board.entry" type="checkbox"
                          :checked="canCreateBoard(board.id)" :disabled="activeRole.name === '系统管理员'"
                          @change="toggleBoardPermission(board.id, 'create', ($event.target as HTMLInputElement).checked)" /><span
                          v-else>—</span></label><label><input v-if="board.entry" type="checkbox"
                          :checked="canModifyBoard(board.id)" :disabled="activeRole.name === '系统管理员'"
                          @change="toggleBoardPermission(board.id, 'modify', ($event.target as HTMLInputElement).checked)" /><span
                          v-else>—</span></label></div>
                  </div>
                </section>
              </template>
            </div>
          </div>
          <div v-else class="permission-data-card-new">
            <div class="permission-filter"><span class="permission-filter-label">角色</span><select
                v-model="permissionRole">
                <option value="all">全部角色</option>
                <option v-for="role in roles" :key="role.name" :value="role.name">{{ role.name }}</option>
              </select><label class="search-field">
                <IconSearch :size="15" /><input v-model="userSearch" placeholder="搜工号或姓名" />
              </label><small>可选值更新于 2026-09-22 15:30</small></div>
            <div class="permission-data-columns">
              <div class="permission-data-col">
                <div class="perm-col-title">用户 <span>{{ permissionUsers.length }}</span></div><button
                  v-for="user in permissionUsers" :key="user.id" class="permission-user-item"
                  :class="{ active: permissionUserId === user.id }" @click="permissionUserId = user.id"><strong>{{
                    user.name }}
                    · {{ user.empNo }}</strong><small>{{ user.dataPerms ? `已配
                    ${user.dataPerms}/${visibleBoardsForUser(user).length} 块看板` : '未配（全部可见）' }}</small></button>
              </div>
              <div class="permission-data-col">
                <div class="perm-col-title">可见看板</div>
                <div v-if="selectedPermissionUser" class="perm-board-summary">{{ selectedPermissionUser.name }} 可见 {{
                  visibleBoardsForUser(selectedPermissionUser).length }} 块看板</div><template
                  v-for="group in visibleBoardGroups" :key="group.name">
                  <div class="perm-board-group-title">{{ group.name }}</div><button v-for="board in group.boards"
                    :key="board.id" class="permission-board-item" :class="{ active: permissionBoard === board.name }"
                    @click="permissionBoard = board.name"><strong>{{ board.name }}</strong><small>{{
                      selectedPermissionUser && selectedPermissionUser.dataPerms ? '已配' : '未配（全部可见）' }}</small></button>
                </template>
              </div>
              <div class="permission-data-col permission-data-detail"><template
                  v-if="selectedPermissionUser && selectedBoardConfig">
                  <div class="data-perm-detail-header"><strong>{{ permissionBoard }}</strong><span
                      v-if="selectedPermissionUser.dataPerms" class="detail-chip on">已配置数据权限</span></div>
                  <p class="perm-dim-scope">该看板可配维度：{{ selectedBoardConfig.dims.join(' / ') }}</p>
                  <div v-for="dim in selectedBoardConfig.dims" :key="dim" class="permission-dim"><strong>{{ dim
                      }}</strong>
                    <div><label v-for="option in dataPermOptions[dim]" :key="option"
                        :class="{ checked: selectedPermissionUser.dataPerms }"><input type="checkbox"
                          :checked="!!selectedPermissionUser.dataPerms" @change="notify('数据权限变更已暂存')" />{{ option
                        }}</label></div>
                  </div>
                  <div class="permission-copy-row"><span>从其他看板复制</span><select>
                      <option>选择一块已配的看板</option>
                    </select><button class="button primary" @click="notify('数据权限已保存（演示）')">
                      <IconDeviceFloppy :size="15" />保存
                    </button><button class="button secondary" @click="notify('已清除数据权限（演示）')">清除（回到全部可见）</button></div>
                </template>
                <div v-else class="empty-state">请先选择用户和看板</div>
              </div>
            </div>
          </div>
        </section>

        <section v-else-if="false" class="page-content">
          <div class="sub-tabs"><button :class="{ active: permissionTab === 'catalog' }"
              @click="permissionTab = 'catalog'">目录权限</button><button :class="{ active: permissionTab === 'data' }"
              @click="permissionTab = 'data'">数据权限</button></div>
          <div v-if="permissionTab === 'catalog'" class="permission-card master-detail">
            <aside class="master-list">
              <div class="list-title">角色 <span>{{ filteredRoles.length }}</span></div><label
                class="search-field compact">
                <IconSearch :size="15" /><input v-model="roleSearch" placeholder="搜索角色" />
              </label><button v-for="role in filteredRoles" :key="role.name" class="list-option role-option"
                :class="{ active: selectedRole === role.name }" @click="selectedRole = role.name"><span
                  class="role-avatar">
                  <IconShieldCheck :size="15" />
                </span><span><strong>{{ role.name }}</strong><small>{{ role.users }} 位用户</small></span>
                <IconChevronRight :size="15" />
              </button>
            </aside>
            <div class="detail-panel permission-detail">
              <div class="role-detail-heading">
                <div>
                  <h2>{{ activeRole?.name }}</h2>
                  <p>{{ activeRole?.description }}</p>
                </div><button class="button primary" @click="notify('权限修改已暂存，等待接口接入')">
                  <IconDeviceFloppy :size="15" />保存权限
                </button>
              </div>
              <div class="permission-summary"><span>已授权看板</span><strong>{{ activeRole?.boards }}<small> / {{ totalBoards
                    }}</small></strong><i /><span>数据范围</span><strong>全部工厂</strong></div>
              <div v-for="group in catalog" :key="group.id" class="permission-group">
                <div class="group-heading"><span class="group-icon">
                    <IconFolder :size="16" />
                  </span><strong>{{ group.name }}</strong><small>{{ group.children.length }} 个子项</small></div>
                <div class="permission-checks"><template v-for="board in group.children" :key="board.id"><label
                      v-if="board.type === 'board'"><input type="checkbox"
                        :checked="activeRole?.name === '系统管理员' || group.enabled" @change="notify('权限变更已暂存')" /><span>{{
                        board.name }}</span></label><label v-for="nested in board.children || []"
                      :key="nested.id"><input type="checkbox" :checked="activeRole?.name === '系统管理员'"
                        @change="notify('权限变更已暂存')" /><span>{{ nested.name }}</span></label></template>
                </div>
              </div>
            </div>
          </div>
          <div v-else class="data-permission">
            <div class="permission-filter"><span>角色</span><select v-model="permissionRole">
                <option value="all">全部角色</option>
                <option v-for="role in roles" :key="role.name" :value="role.name">{{ role.name }}</option>
              </select><label class="search-field">
                <IconSearch :size="15" /><input v-model="userSearch" placeholder="搜工号或姓名" />
              </label><small>选择用户后配置其数据范围</small></div>
            <div class="permission-data-body">
              <div class="perm-col">
                <div class="perm-col-title">用户 <span>{{ filteredUsers.length }}</span></div><button
                  v-for="user in filteredUsers" :key="user.id" class="perm-list-option"
                  :class="{ active: permissionUserId === user.id }" @click="permissionUserId = user.id"><span
                    class="user-avatar">{{ user.name.slice(0, 1) }}</span><span><strong>{{ user.name
                      }}</strong><small>{{
                      user.empNo }} · {{ user.role }}</small></span></button>
              </div>
              <div class="perm-col">
                <div class="perm-col-title">可见看板</div><template v-for="group in catalog" :key="group.id">
                  <div class="perm-board-option">
                    <IconFolder :size="15" /><span>{{ group.name }}</span>
                  </div><template v-for="board in group.children" :key="board.id"><button v-if="board.type === 'board'"
                      class="perm-board-option child" :class="{ active: permissionBoard === board.name }"
                      @click="permissionBoard = board.name">
                      <IconLayoutDashboard :size="14" /><span>{{ board.name }}</span>
                    </button><template v-else>
                      <div class="perm-board-option child">
                        <IconFolder :size="14" /><span>{{ board.name }}</span>
                      </div><button v-for="nested in board.children" :key="nested.id"
                        class="perm-board-option child nested-board"
                        :class="{ active: permissionBoard === nested.name }" @click="permissionBoard = nested.name">
                        <IconLayoutDashboard :size="14" /><span>{{ nested.name }}</span>
                      </button>
                    </template></template>
                </template>
              </div>
              <div class="perm-col perm-detail">
                <div class="perm-col-title">数据范围</div>
                <div class="selected-board">
                  <IconLayoutDashboard :size="17" /><strong>{{ permissionBoard }}</strong>
                </div>
                <div v-for="scope in ['基地', '部门', '车间', '工序段', '线体']" :key="scope" class="scope-row"><span>{{ scope
                    }}</span><strong>全部{{ scope }}</strong></div><button class="button primary"
                  @click="notify(`已暂存${selectedUser?.name ?? ''}的数据权限`)">
                  <IconDeviceFloppy :size="15" />保存数据权限
                </button>
              </div>
            </div>
          </div>
        </section>

        <section v-else class="page-content system-page">
          <div class="system-grid">
            <article class="settings-card">
              <div class="settings-header"><span class="card-icon blue">
                  <IconLock :size="17" />
                </span>
                <div>
                  <h2>单点登录（OAuth2 / OIDC）</h2>
                  <p>与统一身份平台（IAM）对接，启用后用户通过 IAM 登录本系统</p>
                </div><span class="status-pill good">● 已启用</span>
              </div>
              <div class="setting-row">
                <div><strong>单点登录配置</strong><small>统一身份平台登录配置</small></div><button class="button primary"
                  @click="notify('SSO 配置将在接口接入后开放')">配置</button>
              </div>
              <div class="setting-row"><span>Issuer</span><code>https://iam.example.com/realms/sr</code></div>
              <div class="setting-row"><span>Client ID</span><code>smt-dashboard</code></div>
            </article>
            <article class="settings-card">
              <div class="settings-header"><span class="card-icon violet">
                  <IconSwitch3 :size="17" />
                </span>
                <div>
                  <h2>会话策略</h2>
                  <p>登录超时</p>
                </div><span class="tag">登录超时</span>
              </div><label class="number-setting"><span>个人账号闲置多少分钟后自动登出</span><span class="number-input"><input
                    v-model.number="sessionMinutes" type="number" min="1" />分钟</span></label><label
                class="check-line"><input v-model="genericExempt" type="checkbox" />通用账号（车间公共展示）不参与自动登出</label><button
                class="button primary" @click="notify('会话策略已保存（演示）')">
                <IconDeviceFloppy :size="15" />保存
              </button>
            </article>
            <article class="settings-card">
              <div class="settings-header"><span class="card-icon green">
                  <IconRefresh :size="17" />
                </span>
                <div>
                  <h2>IAM 同步状态</h2>
                  <p>账号同步</p>
                </div><span class="status-pill off">● 有失败记录</span>
              </div>
              <div class="sync-metrics">
                <div><strong>2026/09/22 15:30:00</strong><span>上次同步</span></div>
                <div><strong>1284</strong><span>同步人数</span></div>
                <div><strong class="danger-text">3</strong><span>失败</span></div>
              </div>
              <div class="sync-alert">⚠ 有 3 条没同步进来，这批人登不进去，建议先查他们。</div><button class="button primary"
                @click="notify('IAM 同步将在接口接入后开放')">
                <IconRefresh :size="15" />立即同步
              </button>
            </article>
          </div>
        </section>
      </main>
    </div>
    <transition name="toast">
      <div v-if="toast" class="toast">
        <IconCircleCheck :size="17" />{{ toast }}
      </div>
    </transition>
  </div>
</template>

<style scoped>
.admin-shell {
  --bg: #0b0f17;
  --surface: #131a26;
  --surface-2: #1a2332;
  --surface-3: #212b3e;
  --border: rgba(255, 255, 255, .06);
  --border-strong: rgba(255, 255, 255, .14);
  --text: #edf2f7;
  --muted: #94a3b8;
  --faint: #64748b;
  --blue: #3b82f6;
  --cyan: #14b8a6;
  --green: #4ade80;
  --amber: #facc15;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  color: var(--text);
  background: var(--bg);
  font: 13px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
}

.admin-topbar {
  height: 56px;
  flex: 0 0 56px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 24px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
}

.admin-brand,
.admin-account,
.sidebar-heading,
.back-dashboard,
.side-item,
.toolbar-actions,
.button,
.search-field,
.status-pill,
.name-cell,
.role-option,
.settings-header,
.status-text {
  display: flex;
  align-items: center;
}

.admin-brand {
  gap: 10px;
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
}

.admin-brand img {
  width: 112px;
  height: 25px;
  object-fit: contain;
}

.brand-divider {
  width: 1px;
  height: 18px;
  background: var(--border-strong);
}

.icon-button {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  color: var(--muted);
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
}

.icon-button:hover,
.back-dashboard:hover {
  color: var(--text);
  background: var(--surface);
}

.admin-account {
  gap: 8px;
}

.account-avatar,
.user-avatar,
.role-avatar {
  display: grid;
  place-items: center;
  flex: none;
  border-radius: 50%;
}

.account-avatar {
  width: 27px;
  height: 27px;
  color: #fff;
  background: linear-gradient(135deg, #3b82f6, #8b5cf6);
  font-size: 11px;
}

.account-role {
  color: var(--faint);
  font-size: 11px;
}

.admin-body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.admin-sidebar {
  display: flex;
  flex: 0 0 220px;
  flex-direction: column;
  min-height: 0;
  padding: 16px 12px;
  border-right: 1px solid var(--border);
  background: var(--bg);
}

.sidebar-heading {
  gap: 9px;
  margin: 0 10px 20px;
  color: var(--text);
  font-weight: 600;
}

.sidebar-heading svg {
  color: var(--blue);
}

.back-dashboard {
  width: 100%;
  gap: 8px;
  padding: 8px 12px;
  color: var(--muted);
  border: 0;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  text-align: left;
}

.sidebar-rule {
  height: 1px;
  margin: 10px 4px 12px;
  background: var(--border);
}

.side-item {
  position: relative;
  width: 100%;
  gap: 10px;
  padding: 10px 12px;
  margin-bottom: 3px;
  color: var(--muted);
  border: 0;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  text-align: left;
}

.side-item:hover {
  color: var(--text);
  background: var(--surface);
}

.side-item.active {
  color: #fff;
  background: var(--surface-2);
}

.side-item.active::before {
  position: absolute;
  left: 0;
  width: 3px;
  height: 16px;
  border-radius: 0 2px 2px 0;
  background: var(--blue);
  content: '';
}

.side-item.active svg:first-child {
  color: #7dd3fc;
}

.side-arrow {
  margin-left: auto;
  color: var(--faint);
}

.sidebar-foot {
  margin-top: auto;
  padding: 14px 8px 0;
  color: var(--faint);
  border-top: 1px solid var(--border);
  font-size: 11px;
}

.online-dot,
.status-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 6px;
  border-radius: 50%;
  background: var(--green);
  box-shadow: 0 0 7px rgba(74, 222, 128, .65);
}

.admin-main {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: clamp(24px, 2.2vw, 40px) clamp(20px, 2.6vw, 56px) 50px;
  background: var(--bg);
}

.page-heading,
.page-content {
  width: 100%;
  max-width: none;
  margin-left: auto;
  margin-right: auto;
}

.page-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 24px;
}

.page-heading h1 {
  margin: 0;
  color: var(--text);
  font-size: 20px;
  font-weight: 600;
}

.page-heading p {
  max-width: 980px;
  margin: 6px 0 0;
  color: var(--muted);
}

.mock-badge,
.tag {
  padding: 4px 9px;
  color: var(--amber);
  border: 1px solid rgba(250, 204, 21, .28);
  border-radius: 4px;
  background: rgba(250, 204, 21, .08);
  font-size: 10px;
  white-space: nowrap;
}

.action-bar,
.panel-toolbar,
.permission-filter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  min-height: 54px;
  padding: 10px 16px;
  margin-bottom: 14px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--muted);
}

.action-bar strong {
  color: var(--text);
}

.toolbar-actions {
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

.button {
  justify-content: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 12px;
  color: var(--muted);
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  cursor: pointer;
  white-space: nowrap;
}

.button:hover {
  color: var(--text);
  border-color: rgba(59, 130, 246, .6);
}

.button.primary {
  color: #fff;
  border-color: var(--blue);
  background: var(--blue);
}

.button.secondary {
  background: transparent;
}

.search-field {
  gap: 7px;
  height: 34px;
  min-width: 190px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface-2);
  color: var(--muted);
}

.search-field:focus-within {
  border-color: var(--blue);
  box-shadow: 0 0 0 3px rgba(59, 130, 246, .18);
}

.search-field input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: 0;
  color: var(--text);
  background: transparent;
  font: inherit;
}

.search-field input::placeholder {
  color: var(--faint);
}

.search-field.compact {
  width: 100%;
  min-width: 0;
  margin: 10px 0;
}

.data-table,
.permission-card,
.data-permission,
.settings-card {
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.table-head,
.table-row {
  display: grid;
  grid-template-columns: minmax(230px, 1.5fr) 90px minmax(190px, 1fr) 110px 140px;
  align-items: center;
  min-height: 50px;
  padding: 0 18px;
}

.catalog-table>.table-head {
  grid-template-columns: 26px minmax(220px, 1.4fr) 90px minmax(190px, 1fr) 110px 190px;
}

.table-head {
  min-height: 38px;
  color: var(--faint);
  background: var(--surface-2);
  font-size: 11px;
  letter-spacing: .3px;
}

.table-row {
  border-top: 1px solid var(--border);
}

.table-row:hover {
  background: rgba(33, 43, 62, .45);
}

.folder-row,
.board-row {
  grid-template-columns: 26px minmax(220px, 1.4fr) 90px minmax(190px, 1fr) 110px 190px;
}

.name-cell {
  min-width: 0;
  gap: 10px;
}

.name-cell strong,
.name-cell small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.name-cell small {
  margin-top: 3px;
  color: var(--faint);
  font-size: 11px;
}

.folder-icon,
.role-avatar {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  color: #7dd3fc;
  border-radius: 5px;
  background: rgba(125, 211, 252, .1);
}

.tree-toggle {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  color: var(--muted);
  border: 0;
  background: transparent;
  cursor: pointer;
}

.board-row {
  color: var(--muted);
}

.board-indent {
  width: 1px;
  height: 23px;
  margin-left: 11px;
  border-left: 1px dashed var(--border-strong);
}

.board-name {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-left: 9px;
}

.board-name svg {
  color: var(--faint);
}

.muted {
  color: var(--muted);
}

.row-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.row-actions button {
  padding: 0;
  color: #5bd3dc;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.row-actions button:hover {
  color: #a2f4f7;
}

.row-actions button.danger {
  color: #f87171;
}

.role-info-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 16px;
  margin-bottom: 14px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-2);
}

.role-info-bar strong {
  display: block;
  color: var(--text);
  font-size: 15px;
}

.role-info-bar small {
  display: block;
  margin-top: 4px;
  color: var(--muted);
}

.source-tag,
.dp-tag {
  color: var(--muted);
  font-size: 11px;
}

.source-tag.iam {
  color: #7dd3fc;
}

.source-tag.local {
  color: #c4b5fd;
}

.dp-tag.on {
  color: var(--green);
}

.dp-tag.off {
  color: var(--faint);
}

.danger-text {
  color: #f87171;
}

.sync-alert {
  margin: 0 0 15px;
  padding: 10px 12px;
  color: #fbbf24;
  border: 1px solid rgba(251, 191, 36, .25);
  border-radius: 5px;
  background: rgba(251, 191, 36, .08);
  font-size: 12px;
}

.switch {
  width: 36px;
  height: 20px;
  padding: 3px;
  border: 0;
  border-radius: 20px;
  background: #334153;
  cursor: pointer;
}

.switch span {
  display: block;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #96a3b1;
  transition: transform .18s;
}

.switch.on {
  background: #157f88;
}

.switch.on span {
  background: #d9ffff;
  transform: translateX(16px);
}

.status-text {
  color: var(--green);
  font-size: 12px;
}

.status-pill {
  width: max-content;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 4px;
  font-size: 11px;
}

.status-pill.good {
  color: var(--green);
  background: rgba(74, 222, 128, .1);
}

.status-pill.off {
  color: var(--faint);
  background: rgba(148, 163, 184, .1);
}

.empty-state {
  padding: 48px;
  color: var(--faint);
  text-align: center;
}

.table-note {
  margin: 13px 0 0;
  color: var(--faint);
  font-size: 11px;
}

.sub-tabs {
  display: flex;
  gap: 22px;
  margin-bottom: 16px;
  border-bottom: 1px solid var(--border);
}

.sub-tabs button {
  padding: 0 2px 11px;
  color: var(--muted);
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  cursor: pointer;
}

.sub-tabs button.active {
  color: var(--text);
  border-bottom-color: var(--blue);
  font-weight: 600;
}

.master-detail {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  min-height: 470px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.master-list {
  min-width: 0;
  padding: 14px 9px;
  border-right: 1px solid var(--border);
}

.list-title {
  display: flex;
  justify-content: space-between;
  padding: 6px 8px 12px;
  color: var(--text);
  border-bottom: 1px solid var(--border);
  font-weight: 600;
}

.list-title span {
  color: var(--faint);
  font-weight: 400;
}

.list-option {
  display: flex;
  align-items: center;
  width: 100%;
  gap: 8px;
  padding: 10px 8px;
  margin-top: 3px;
  color: var(--muted);
  border: 0;
  border-radius: 5px;
  background: transparent;
  cursor: pointer;
  text-align: left;
}

.list-option:hover,
.list-option.active {
  color: var(--text);
  background: var(--surface-2);
}

.list-option.active {
  box-shadow: inset 2px 0 0 var(--blue);
}

.list-option strong,
.list-option small {
  display: block;
}

.list-option small {
  margin-top: 2px;
  color: var(--faint);
  font-size: 11px;
}

.list-option>strong:last-child,
.list-option>svg {
  margin-left: auto;
}

.list-option>svg {
  color: var(--faint);
}

.detail-panel {
  min-width: 0;
  padding: 18px 22px 24px;
}

.panel-toolbar {
  min-height: 42px;
  padding: 0 0 14px;
  margin: 0;
  border: 0;
  border-bottom: 1px solid var(--border);
  border-radius: 0;
  background: transparent;
}

.user-table .table-head,
.user-table .table-row {
  grid-template-columns: 95px minmax(120px, 1fr) minmax(170px, 1.5fr) 110px 90px minmax(150px, 1fr) 150px;
}

.role-user-table .table-head,
.role-user-table .table-row {
  grid-template-columns: 95px minmax(120px, 1fr) minmax(170px, 1.5fr) 90px minmax(150px, 1fr);
}

.user-avatar {
  width: 29px;
  height: 29px;
  color: #a8dcff;
  background: rgba(59, 130, 246, .16);
  font-size: 12px;
}

.role-label {
  color: var(--text);
}

.role-detail-layout {
  border: 0;
  border-radius: 0;
  min-height: 0;
}

.role-detail-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 15px;
  padding-bottom: 17px;
  margin-bottom: 16px;
  border-bottom: 1px solid var(--border);
}

.role-detail-heading h2,
.settings-header h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.role-detail-heading p,
.settings-header p {
  margin: 5px 0 0;
  color: var(--muted);
  font-size: 12px;
}

.permission-detail {
  padding-top: 20px;
}

.permission-summary {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 16px 0;
  color: var(--muted);
}

.permission-summary strong {
  color: var(--text);
  font-size: 16px;
}

.permission-summary small {
  color: var(--faint);
  font-size: 12px;
  font-weight: 400;
}

.permission-summary i {
  width: 1px;
  height: 18px;
  margin: 0 8px;
  background: var(--border-strong);
}

.group-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 0 9px;
  border-top: 1px solid var(--border);
}

.group-heading small {
  color: var(--faint);
}

.group-icon {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  color: #7dd3fc;
  border-radius: 4px;
  background: rgba(125, 211, 252, .1);
}

.permission-checks {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  padding: 0 0 14px 32px;
}

.permission-checks label {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 175px;
  color: var(--muted);
  font-size: 12px;
  cursor: pointer;
}

.permission-checks input {
  accent-color: var(--blue);
}

.permission-filter {
  justify-content: flex-start;
  border-radius: 8px 8px 0 0;
  margin: 0;
  border-width: 0 0 1px;
}

.permission-filter select {
  height: 34px;
  padding: 0 10px;
  color: var(--text);
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface-2);
  outline: 0;
}

.permission-filter small {
  margin-left: auto;
  color: var(--faint);
}

.permission-data-body {
  display: grid;
  grid-template-columns: 300px 250px minmax(240px, 1fr);
  min-height: 460px;
  max-height: min(560px, calc(100vh - 260px));
  overflow: hidden;
}

.perm-col {
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 15px 12px;
  border-right: 1px solid var(--border);
}

.perm-col:last-child {
  border-right: 0;
}

.perm-col-title {
  display: flex;
  justify-content: space-between;
  padding: 0 7px 11px;
  color: var(--text);
  border-bottom: 1px solid var(--border);
  font-weight: 600;
}

.perm-col-title span {
  color: var(--faint);
  font-weight: 400;
}

.perm-list-option,
.perm-board-option {
  display: flex;
  align-items: center;
  width: 100%;
  gap: 8px;
  padding: 9px 7px;
  color: var(--muted);
  border: 0;
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
  text-align: left;
}

.perm-list-option:hover,
.perm-list-option.active,
.perm-board-option:hover,
.perm-board-option.active {
  color: var(--text);
  background: var(--surface-2);
}

.perm-list-option strong,
.perm-list-option small {
  display: block;
}

.perm-list-option small {
  margin-top: 2px;
  color: var(--faint);
  font-size: 11px;
}

.perm-board-option svg {
  color: #7dd3fc;
  flex: none;
}

.perm-board-option small {
  margin-left: auto;
  color: var(--faint);
}

.perm-board-option.child {
  padding-left: 25px;
  font-size: 12px;
}

.selected-board {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 0;
  color: var(--text);
  border-bottom: 1px solid var(--border);
}

.selected-board svg {
  color: #7dd3fc;
}

.scope-row {
  display: flex;
  justify-content: space-between;
  padding: 14px 0;
  color: var(--muted);
  border-bottom: 1px solid var(--border);
}

.scope-row strong {
  color: var(--text);
  font-weight: 500;
}

.perm-detail .button {
  margin-top: 18px;
}

.system-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}

.settings-card {
  padding: 0 20px 18px;
}

.settings-header {
  min-height: 64px;
  gap: 11px;
  margin: 0 -20px 4px;
  padding: 12px 20px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-2);
}

.settings-header .status-pill,
.settings-header .tag {
  margin-left: auto;
}

.card-icon {
  display: grid;
  place-items: center;
  width: 31px;
  height: 31px;
  flex: none;
  border-radius: 5px;
}

.card-icon.blue {
  color: #7ab3ff;
  background: rgba(59, 130, 246, .15);
}

.card-icon.violet {
  color: #b8a2ff;
  background: rgba(139, 92, 246, .15);
}

.card-icon.green {
  color: var(--green);
  background: rgba(74, 222, 128, .12);
}

.card-icon.amber {
  color: var(--amber);
  background: rgba(250, 204, 21, .12);
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-height: 49px;
  padding: 5px 0;
  border-bottom: 1px solid var(--border);
}

.setting-row:last-child {
  border-bottom: 0;
}

.setting-row strong,
.setting-row small {
  display: block;
}

.setting-row small {
  margin-top: 2px;
  color: var(--muted);
  font-size: 11px;
}

.setting-row code {
  margin-left: auto;
  overflow-wrap: anywhere;
  color: #b3d9ee;
  font: 11px 'SFMono-Regular', Consolas, monospace;
}

.number-setting {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 17px 0;
  color: var(--muted);
  border-bottom: 1px solid var(--border);
}

.number-input {
  display: flex;
  align-items: center;
  gap: 7px;
}

.number-input input {
  width: 65px;
  padding: 7px 8px;
  color: var(--text);
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  background: var(--surface-2);
  outline: 0;
}

.check-line {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 17px 0;
  color: var(--muted);
}

.check-line input {
  accent-color: var(--blue);
}

.sync-metrics {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  padding: 17px 0 18px;
}

.sync-metrics div {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-left: 13px;
  border-right: 1px solid var(--border);
}

.sync-metrics div:first-child {
  padding-left: 0;
}

.sync-metrics div:last-child {
  border: 0;
}

.sync-metrics strong {
  font-size: 17px;
}

.sync-metrics span {
  color: var(--faint);
  font-size: 11px;
}

.toast {
  position: fixed;
  right: 28px;
  bottom: 28px;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 11px 15px;
  color: #dfffee;
  border: 1px solid rgba(74, 222, 128, .35);
  border-radius: 6px;
  background: #13271f;
  box-shadow: 0 8px 30px rgba(0, 0, 0, .35);
}

.toast svg {
  color: var(--green);
}

.toast-enter-active,
.toast-leave-active {
  transition: opacity .2s, transform .2s;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

@media (max-width: 1100px) {
  .admin-main {
    padding: 26px 24px 40px;
  }

  .permission-data-body {
    grid-template-columns: 240px 220px minmax(220px, 1fr);
  }

  .master-detail {
    grid-template-columns: 210px minmax(0, 1fr);
  }

  .system-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 760px) {
  .admin-topbar {
    padding: 0 14px;
  }

  .admin-brand img {
    width: 92px;
  }

  .admin-brand>span:last-child,
  .account-role {
    display: none;
  }

  .admin-sidebar {
    flex-basis: 58px;
    padding: 16px 8px;
  }

  .sidebar-heading span,
  .back-dashboard span,
  .side-item span,
  .side-arrow,
  .sidebar-foot {
    display: none;
  }

  .sidebar-heading,
  .back-dashboard,
  .side-item {
    justify-content: center;
    margin-left: 0;
    margin-right: 0;
    padding: 10px 0;
  }

  .sidebar-rule {
    margin-left: 0;
    margin-right: 0;
  }

  .admin-main {
    padding: 22px 14px 35px;
  }

  .page-heading {
    margin-bottom: 20px;
  }

  .page-heading p {
    font-size: 12px;
  }

  .mock-badge {
    display: none;
  }

  .action-bar,
  .panel-toolbar,
  .permission-filter {
    align-items: stretch;
    flex-direction: column;
  }

  .toolbar-actions {
    justify-content: flex-start;
  }

  .search-field {
    width: 100%;
  }

  .data-table {
    overflow-x: auto;
  }

  .table-head,
  .table-row {
    min-width: 860px;
  }

  .master-detail {
    display: block;
    min-height: 0;
  }

  .master-list {
    border-right: 0;
    border-bottom: 1px solid var(--border);
  }

  .detail-panel {
    padding: 16px 14px 20px;
    overflow: hidden;
  }

  .permission-data-body {
    display: block;
    max-height: none;
    overflow: visible;
  }

  .perm-col {
    max-height: 260px;
    border-right: 0;
    border-bottom: 1px solid var(--border);
  }

  .perm-col:last-child {
    border-bottom: 0;
  }

  .role-detail-heading {
    flex-direction: column;
  }

  .system-grid {
    width: 100%;
  }

  .settings-header {
    align-items: flex-start;
  }

  .settings-header .status-pill,
  .settings-header .tag {
    margin-left: auto;
  }

  .setting-row code {
    max-width: 55%;
    text-align: right;
  }

  .toast {
    right: 14px;
    bottom: 14px;
    left: 14px;
  }
}

@media (max-width: 480px) {
  .admin-account>span:not(.account-avatar) {
    display: none;
  }

  .admin-main {
    padding-left: 10px;
    padding-right: 10px;
  }

  .admin-brand {
    gap: 7px;
    font-size: 12px;
  }

  .admin-brand img {
    width: 82px;
  }

  .permission-checks {
    padding-left: 0;
  }

  .permission-checks label {
    min-width: 100%;
  }

  .sync-metrics strong {
    font-size: 14px;
  }

  .settings-card {
    padding-left: 14px;
    padding-right: 14px;
  }

  .settings-header {
    margin-left: -14px;
    margin-right: -14px;
    padding-left: 14px;
    padding-right: 14px;
  }

  .settings-header h2 {
    font-size: 14px;
  }
}
</style>
