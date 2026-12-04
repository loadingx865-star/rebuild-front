<script setup lang="ts">
import AdminDialogCloseButton from './AdminDialogCloseButton.vue'
import { computed, onMounted, ref, watch } from 'vue'
import { IconEdit, IconPlus, IconTrash } from '@tabler/icons-vue'
import AdminConfirmDialog from './AdminConfirmDialog.vue'
import { useMessage } from '@/composables/useMessage'
import AdminSearchInput from '@/components/common/AdminSearchInput.vue'
import { listAdminUsers, getAdminUser, createAdminUser, updateAdminUser, deleteAdminUser, unlockAdminUser, getAdminUserPassword, resetAdminUserPassword, listAdminRoles, listRoleUsers, createAdminRole, updateAdminRole, deleteAdminRole, type AdminUser, type Role, type UserPasswordMetadata } from '@/api/admin'

const tab = ref<'users' | 'roles'>('users')
const users = ref<AdminUser[]>([])
const allUsers = ref<AdminUser[]>([])
const roles = ref<Role[]>([])
const members = ref<AdminUser[]>([])
const total = ref(0)
const memberTotal = ref(0)
const page = ref(1)
const memberPage = ref(1)
const keyword = ref('')
const sourceFilter = ref<'all' | 'iam' | 'local'>('all')
const memberKeyword = ref('')
const roleKeyword = ref('')
const visibleRoles = computed(() => roles.value.filter((role) => role.name.toLowerCase().includes(roleKeyword.value.trim().toLowerCase())))
const selectedRoleId = ref('')
const selectedRole = computed(() => roles.value.find((role) => role.roleId === selectedRoleId.value))
const modal = ref<'user' | 'role' | null>(null)
const editingUser = ref<AdminUser | null>(null)
const editingRole = ref<Role | null>(null)
const userDraft = ref({ account: '', displayName: '', accountType: 'personal' as 'personal' | 'shared', roleIds: [] as string[], expiresAt: '', localEnabled: true, initialPassword: '', confirmPassword: '' })
const passwordTarget = ref<AdminUser | null>(null)
const passwordMetadata = ref<UserPasswordMetadata | null>(null)
const passwordEtag = ref('')
const passwordDraft = ref({ password: '', confirm: '' })
const passwordError = ref('')
const passwordBusy = ref(false)
const passwordLoading = ref(false)
const roleDraft = ref({ name: '', description: '', enabled: true })
const roleToggleTarget = ref<Role | null>(null)
const roleToggleFromEdit = ref(false)
const deleteTarget = ref<{ kind: 'user'; user: AdminUser } | { kind: 'role'; role: Role } | null>(null)
const deleteMessage = computed(() => deleteTarget.value?.kind === 'user'
  ? `确定删除账号「${deleteTarget.value.user.account}」吗？`
  : `确定删除角色「${deleteTarget.value?.role.name}」吗？`)
const deleteDescription = computed(() => deleteTarget.value?.kind === 'user'
  ? '此操作将软删除该账号。'
  : `当前关联 ${deleteTarget.value?.role.userCount ?? 0} 个账号，请确认后继续。`)
const busy = ref(false)
const loading = ref(false)
const rolesLoading = ref(false)
const membersLoading = ref(false)
const { showMessage } = useMessage()
const roleTooltip = ref<{ text: string; left: number; top: number; above: boolean } | null>(null)
let roleTooltipHideTimer: number | null = null
let userRequest = 0
let memberRequest = 0
let memberRoleId = ''
function showRoleTooltip(event: MouseEvent | FocusEvent, names: string[]) {
  if (!names.length) return
  if (roleTooltipHideTimer !== null) {
    window.clearTimeout(roleTooltipHideTimer)
    roleTooltipHideTimer = null
  }
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const width = Math.min(560, window.innerWidth - 24)
  const above = rect.bottom + 120 > window.innerHeight
  roleTooltip.value = {
    text: names.join('、'),
    left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
    top: above ? rect.top - 8 : rect.bottom + 8,
    above,
  }
}
function hideRoleTooltip() {
  if (roleTooltipHideTimer !== null) window.clearTimeout(roleTooltipHideTimer)
  roleTooltipHideTimer = window.setTimeout(() => {
    roleTooltip.value = null
    roleTooltipHideTimer = null
  }, 160)
}
function keepRoleTooltip() {
  if (roleTooltipHideTimer !== null) {
    window.clearTimeout(roleTooltipHideTimer)
    roleTooltipHideTimer = null
  }
}
const status = (user: AdminUser) => user.employmentStatus === 'terminated' ? '已离职' : !user.localEnabled ? '已禁用' : user.accessState === 'expired' ? '已到期' : user.accessState === 'locked' ? '已锁定' : '正常'
const dataLabel = (user: AdminUser) => user.dataPermission.configuredDashboards ? `已配 ${user.dataPermission.configuredDashboards} / ${user.dataPermission.visibleDashboards} 块看板` : '未配（全部可见）'
const showError = (response: { message: string; traceId?: string }) => { showMessage(response.message || '操作失败，请稍后重试', 'error'); if (response.traceId) console.error('管理接口 traceId:', response.traceId) }

async function loadUsers() {
  const id = ++userRequest; loading.value = true
  try {
    const collected: AdminUser[] = []
    let nextPage = 1
    while (true) {
      const response = await listAdminUsers({ page: nextPage, size: 200 })
      if (id !== userRequest) return
      if (!response.success || !response.data) return showError(response)
      // 列表契约不提供来源；有扩展字段时直接使用，否则以详情为准，限制并发。
      const items = response.data.items
      for (let offset = 0; offset < items.length; offset += 8) {
        const batch = await Promise.all(items.slice(offset, offset + 8).map(async (user) => {
          if ('iamSubjectId' in user) return { success: true as const, data: user }
          const detail = await getAdminUser(user.userId)
          return { ...detail, data: detail.data ? { ...user, ...detail.data } : null }
        }))
        if (id !== userRequest) return
        const failed = batch.find((result) => !result.success || !result.data)
        if (failed && 'message' in failed) return showError(failed)
        collected.push(...batch.flatMap((result) => result.data ? [result.data] : []))
      }
      if (collected.length >= response.data.total || !response.data.items.length) break
      nextPage++
    }
    allUsers.value = collected
    applyUsersFilter()
  } finally { if (id === userRequest) loading.value = false }
}
function applyUsersFilter() {
  const query = keyword.value.trim().toLowerCase()
  const filtered = allUsers.value.filter((user) => {
    const matchesSource = sourceFilter.value === 'all' || (sourceFilter.value === 'iam' ? Boolean(user.iamSubjectId) : !user.iamSubjectId)
    const matchesKeyword = !query || `${user.account} ${user.displayName}`.toLowerCase().includes(query)
    return matchesSource && matchesKeyword
  })
  total.value = filtered.length
  users.value = filtered.slice((page.value - 1) * 50, page.value * 50)
  if (page.value > 1 && !users.value.length && filtered.length) {
    page.value = Math.ceil(filtered.length / 50)
    users.value = filtered.slice((page.value - 1) * 50, page.value * 50)
  }
}
async function loadRoles() {
  rolesLoading.value = true
  try {
    const response = await listAdminRoles()
    if (!response.success || !response.data) return showError(response)
    roles.value = response.data
    if (!roles.value.some((role) => role.roleId === selectedRoleId.value)) selectedRoleId.value = roles.value[0]?.roleId ?? ''
  } finally {
    rolesLoading.value = false
  }
}
async function loadMembers() {
  const id = ++memberRequest
  const roleId = selectedRoleId.value
  if (roleId !== memberRoleId) {
    members.value = []
    memberTotal.value = 0
    memberRoleId = roleId
  }
  if (!roleId) { membersLoading.value = false; return }
  membersLoading.value = true
  try {
    const response = await listRoleUsers(roleId, { keyword: memberKeyword.value.trim(), page: memberPage.value, size: 50 })
    if (id !== memberRequest || roleId !== selectedRoleId.value) return
    if (!response.success || !response.data) return showError(response)
    members.value = response.data.items; memberTotal.value = response.data.total
  } finally {
    if (id === memberRequest) membersLoading.value = false
  }
}
watch([keyword, sourceFilter], () => { page.value = 1 })
watch(tab, hideRoleTooltip)
watch([page, keyword, sourceFilter, allUsers], applyUsersFilter)
watch([selectedRoleId, memberKeyword], () => { memberPage.value = 1 })
watch([selectedRoleId, memberKeyword, memberPage], () => { void loadMembers() })
onMounted(() => { void loadUsers(); void loadRoles() })

async function openUser(user: AdminUser | null) {
  editingUser.value = null
  if (user) {
    const response = await getAdminUser(user.userId)
    if (!response.success || !response.data) return showError(response)
    editingUser.value = { ...user, ...response.data }
  }
  const detail = editingUser.value
  const expiresAt = detail?.expiresAt ? new Date(detail.expiresAt) : null
  const localExpiry = expiresAt ? new Date(expiresAt.getTime() - expiresAt.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : ''
  userDraft.value = { account: detail?.account ?? '', displayName: detail?.displayName ?? '', accountType: detail?.accountType ?? 'personal', roleIds: [...(detail?.roleIds ?? [])], expiresAt: localExpiry, localEnabled: detail?.localEnabled ?? true, initialPassword: '', confirmPassword: '' }
  modal.value = 'user'
}
function isoExpiry(value: string): string | null { return value ? new Date(value).toISOString() : null }
function validatePasswordValue(password: string, confirm: string): string {
  const length = Array.from(password).length
  if (length < 8 || length > 128 || !password.trim() || /[\u0000-\u001f\u007f-\u009f]/.test(password)) return '密码须为 8–128 个字符，不能全为空白或包含控制字符'
  if (password !== confirm) return '两次输入的密码不一致'
  return ''
}
async function saveUser() {
  if (busy.value) return
  if (!editingUser.value && (!userDraft.value.account.trim() || !userDraft.value.displayName.trim())) { showMessage('请输入账号和姓名', 'warning'); return }
  if (!editingUser.value && (userDraft.value.initialPassword || userDraft.value.confirmPassword)) {
    const problem = validatePasswordValue(userDraft.value.initialPassword, userDraft.value.confirmPassword)
    if (problem) { showMessage(problem, 'warning'); return }
  }
  let expiresAt: string | null
  try { expiresAt = isoExpiry(userDraft.value.expiresAt) }
  catch { showMessage('到期时间无效', 'warning'); return }
  busy.value = true
  try {
    const response = editingUser.value
      ? await updateAdminUser(editingUser.value.userId, editingUser.value.iamSubjectId
        ? { roleIds: userDraft.value.roleIds, expiresAt }
        : { roleIds: userDraft.value.roleIds, expiresAt, localEnabled: userDraft.value.localEnabled })
      : await createAdminUser({ account: userDraft.value.account.trim(), displayName: userDraft.value.displayName.trim(), accountType: userDraft.value.accountType, roleIds: userDraft.value.roleIds, expiresAt, ...(userDraft.value.initialPassword ? { initialPassword: userDraft.value.initialPassword } : {}) })
    if (!response.success) return showError(response)
    modal.value = null; showMessage('用户已保存', 'success'); await Promise.all([loadUsers(), loadRoles(), loadMembers()])
  } finally { busy.value = false }
}
async function changeEnabled(user: AdminUser) {
  const response = await updateAdminUser(user.userId, { localEnabled: !user.localEnabled })
  if (!response.success) return showError(response)
  showMessage(user.localEnabled ? '用户已禁用' : '用户已启用', 'success')
  await loadUsers()
}
function removeUser(user: AdminUser) {
  if (busy.value || user.iamSubjectId) return
  deleteTarget.value = { kind: 'user', user: { ...user } }
}
async function unlock(user: AdminUser) {
  const response = await unlockAdminUser(user.userId)
  if (!response.success) return showError(response)
  showMessage('账号已激活', 'success')
  await loadUsers()
}
function openPassword(user: AdminUser) {
  if (busy.value || passwordBusy.value || user.iamSubjectId) return
  passwordTarget.value = user
  passwordMetadata.value = null
  passwordEtag.value = ''
  passwordDraft.value = { password: '', confirm: '' }
  passwordError.value = ''
  void loadPasswordMetadata(user)
}
async function loadPasswordMetadata(user: AdminUser) {
  passwordLoading.value = true
  try {
    const response = await getAdminUserPassword(user.userId)
    if (!response.success || !response.data || !response.etag) {
      if (!response.success) showError(response)
      else showMessage('未返回密码版本，无法安全设置密码', 'error')
      passwordTarget.value = null
      return
    }
    passwordMetadata.value = response.data
    passwordEtag.value = response.etag
  } finally { passwordLoading.value = false }
}
function closePassword() {
  if (passwordBusy.value) return
  passwordTarget.value = null
  passwordMetadata.value = null
  passwordEtag.value = ''
  passwordDraft.value = { password: '', confirm: '' }
  passwordError.value = ''
}
async function savePassword() {
  const user = passwordTarget.value
  if (!user || passwordBusy.value || passwordLoading.value) return
  passwordError.value = validatePasswordValue(passwordDraft.value.password, passwordDraft.value.confirm)
  if (passwordError.value) return
  if (!passwordEtag.value) {
    await loadPasswordMetadata(user)
    if (!passwordEtag.value) return
  }
  const wasConfigured = passwordMetadata.value?.passwordConfigured === true
  passwordBusy.value = true
  try {
    const response = await resetAdminUserPassword(user.userId, passwordDraft.value.password, passwordEtag.value)
    if (!response.success) {
      passwordError.value = response.message || '密码设置失败，请稍后重试'
      if (response.code === 412 || response.code === 428) await loadPasswordMetadata(user)
      return
    }
    passwordTarget.value = null
    passwordMetadata.value = null
    passwordEtag.value = ''
    passwordDraft.value = { password: '', confirm: '' }
    showMessage(wasConfigured ? '密码已重置，用户旧登录已失效' : '密码已设置，用户可使用新密码登录', 'success')
    await loadUsers()
  } finally { passwordBusy.value = false }
}
function openRole(role: Role | null) { editingRole.value = role; roleDraft.value = { name: role?.name ?? '', description: role?.description ?? '', enabled: role?.enabled ?? true }; modal.value = 'role' }
async function saveRole(statusConfirmed = false) {
  if (busy.value) return
  if (!roleDraft.value.name.trim()) { showMessage('请输入角色名称', 'warning'); return }
  if (editingRole.value && roleDraft.value.enabled !== editingRole.value.enabled && !statusConfirmed) {
    roleToggleFromEdit.value = true
    roleToggleTarget.value = { ...editingRole.value, name: roleDraft.value.name.trim() }
    return
  }
  busy.value = true
  try {
    const response = editingRole.value
      ? await updateAdminRole(editingRole.value.roleId, { name: roleDraft.value.name.trim(), description: roleDraft.value.description, enabled: roleDraft.value.enabled })
      : await createAdminRole({ name: roleDraft.value.name.trim(), description: roleDraft.value.description })
    if (!response.success) return showError(response)
    showMessage('角色已保存', 'success')
    roleToggleTarget.value = null
    modal.value = null; await loadRoles()
    if (!editingRole.value && response.data && 'roleId' in response.data) selectedRoleId.value = response.data.roleId
    await loadUsers()
  } finally { busy.value = false }
}
function requestRoleToggle(role: Role) {
  if (role.builtin || busy.value) return
  roleToggleFromEdit.value = false
  roleToggleTarget.value = { ...role }
}
function closeRoleToggle() {
  if (!busy.value) roleToggleTarget.value = null
}
async function confirmRoleToggle() {
  const role = roleToggleTarget.value
  if (!role || busy.value) return
  if (roleToggleFromEdit.value) { await saveRole(true); return }
  busy.value = true
  try {
    const response = await updateAdminRole(role.roleId, { enabled: !role.enabled })
    if (!response.success) return showError(response)
    showMessage(role.enabled ? '角色已停用' : '角色已启用', 'success')
    roleToggleTarget.value = null
    await loadRoles()
  } finally {
    busy.value = false
  }
}
function removeRole(role: Role) {
  if (busy.value || role.builtin) return
  deleteTarget.value = { kind: 'role', role: { ...role } }
}
function closeDelete() { if (!busy.value) deleteTarget.value = null }
async function confirmDelete() {
  const target = deleteTarget.value
  if (!target || busy.value) return
  busy.value = true
  try {
    const response = target.kind === 'user'
      ? await deleteAdminUser(target.user.userId)
      : await deleteAdminRole(target.role.roleId)
    if (!response.success) return showError(response)
    deleteTarget.value = null
    showMessage(target.kind === 'user' ? '用户已删除' : '角色已删除', 'success')
    await Promise.all(target.kind === 'user' ? [loadRoles(), loadUsers(), loadMembers()] : [loadRoles(), loadUsers()])
  } finally { busy.value = false }
}
</script>

<template>
  <div class="admin-users-page">
  <div class="a-tabs"><button :class="{ active: tab === 'users' }" @click="tab = 'users'">用户</button><button :class="{ active: tab === 'roles' }" @click="tab = 'roles'">角色</button></div>
  <section v-if="tab === 'users'" class="users-workspace">
    <aside class="a-list-pane user-source-pane"><div class="a-list-head">用户来源</div><div class="user-source-scroll"><button class="a-list-option" :class="{ active: sourceFilter === 'all' }" @click="sourceFilter = 'all'"><span>全部用户</span><small>{{ allUsers.length }}</small></button><button class="a-list-option" :class="{ active: sourceFilter === 'iam' }" @click="sourceFilter = 'iam'"><span>IAM 同步</span><small>{{ allUsers.filter((user) => Boolean(user.iamSubjectId)).length }}</small></button><button class="a-list-option" :class="{ active: sourceFilter === 'local' }" @click="sourceFilter = 'local'"><span>本地账号</span><small>{{ allUsers.filter((user) => !user.iamSubjectId).length }}</small></button></div></aside>
    <div class="a-detail-pane">
    <div class="a-toolbar"><span>共 {{ total }} 人</span><div><AdminSearchInput v-model="keyword" placeholder="搜索工号或姓名" aria-label="搜索工号或姓名" /><button class="a-button primary" @click="openUser(null)"><IconPlus :size="15" />新增本地账号</button></div></div>
    <div class="a-table-scroll loading-table" :aria-busy="loading"><table class="users-table"><thead><tr><th>工号</th><th>姓名</th><th>角色</th><th>来源</th><th>状态</th><th>数据权限</th><th>操作</th></tr></thead><tbody>
      <tr v-for="user in users" :key="user.userId"><td><span class="cell-ellipsis">{{ user.account }}</span></td><td><strong class="cell-ellipsis">{{ user.displayName }}</strong></td><td><span class="role-cell-text" tabindex="0" @mouseenter="showRoleTooltip($event, user.roleNames)" @mouseleave="hideRoleTooltip" @focus="showRoleTooltip($event, user.roleNames)" @blur="hideRoleTooltip"><template v-if="user.roleNames.length"><span v-for="roleName in user.roleNames" :key="roleName" class="role-tag">{{ roleName }}</span></template><span v-else class="role-empty">未分配</span></span></td><td><span class="a-tag" :class="user.iamSubjectId ? '' : 'green'">{{ user.iamSubjectId ? 'IAM 同步' : '本地账号' }}</span></td><td><span v-if="user.iamSubjectId || user.employmentStatus === 'terminated'" class="a-tag" :class="status(user) === '正常' ? 'green' : 'gray'" title="状态由 IAM 同步，只读">{{ status(user) }}</span><button v-else class="a-switch" :class="{ on: user.localEnabled }" role="switch" :aria-checked="user.localEnabled" :aria-label="`${user.displayName}：${user.localEnabled ? '禁用' : '启用'}`" @click="changeEnabled(user)" /></td><td><span class="cell-ellipsis">{{ dataLabel(user) }}</span></td>
        <td><span class="a-action-row"><button class="a-link" @click="openUser(user)"><IconEdit :size="13" />编辑</button><button v-if="!user.iamSubjectId" class="a-link" @click="openPassword(user)">重置密码</button><button v-if="user.accessState === 'locked' && user.accountType === 'shared' && !user.iamSubjectId" class="a-link" @click="unlock(user)">激活</button><button v-if="!user.iamSubjectId" class="a-link danger" :disabled="busy" @click="removeUser(user)"><IconTrash :size="13" />删除</button></span></td></tr>
    </tbody></table><div v-if="loading" class="table-loading" role="status"><span class="table-loading-spinner" aria-hidden="true" /><span>正在加载用户…</span></div><div v-else-if="!users.length" class="a-empty">没有匹配的用户</div></div>
    <div class="admin-pagination"><button class="a-button" :disabled="page <= 1" @click="page--">上一页</button><span>第 {{ page }} 页</span><button class="a-button" :disabled="page * 50 >= total" @click="page++">下一页</button></div>
    </div>
  </section>
  <section v-else class="role-panel">
    <div class="a-split"><aside class="a-list-pane" :aria-busy="rolesLoading"><div class="a-list-head"><span>角色列表 · {{ roles.length }}</span><button class="a-link" @click="openRole(null)"><IconPlus :size="14" />新增角色</button></div><AdminSearchInput v-model="roleKeyword" class="role-search" placeholder="搜索角色" aria-label="搜索角色" /><div class="role-list-scroll"><div v-if="rolesLoading" class="list-loading" role="status"><span class="table-loading-spinner" aria-hidden="true" /><span>正在加载角色…</span></div><button v-for="role in visibleRoles" :key="role.roleId" class="a-list-option" :class="{ active: selectedRoleId === role.roleId }" :disabled="rolesLoading" @click="selectedRoleId = role.roleId"><span>{{ role.name }}</span><small>{{ role.userCount }} 人</small></button><div v-if="!rolesLoading && !visibleRoles.length" class="a-empty">没有匹配的角色</div></div></aside>
      <div class="a-detail-pane"><div v-if="selectedRole" class="role-info"><div><strong>{{ selectedRole.name }}</strong><span>{{ selectedRole.description || '暂无描述' }}</span><span v-if="selectedRole.builtin" class="a-tag">内置角色</span><span v-else class="a-tag" :class="selectedRole.enabled ? 'green' : 'gray'">{{ selectedRole.enabled ? '启用' : '停用' }}</span></div><div class="a-action-row"><button class="a-link" :disabled="selectedRole.builtin || busy" @click="openRole(selectedRole)">编辑角色</button><button class="a-link" :disabled="selectedRole.builtin || busy" @click="requestRoleToggle(selectedRole)">{{ selectedRole.enabled ? '停用' : '启用' }}</button><button class="a-link danger" :disabled="selectedRole.builtin || busy" @click="removeRole(selectedRole)">删除角色</button></div></div><div class="a-toolbar"><strong>用户列表 <small>共 {{ memberTotal }} 人</small></strong><AdminSearchInput v-model="memberKeyword" placeholder="搜索本角色组内的用户" aria-label="搜索本角色组内的用户" /></div><div class="a-table-scroll loading-table" :aria-busy="membersLoading"><table class="members-table"><thead><tr><th>工号</th><th>姓名</th><th>角色</th><th>状态</th><th>数据权限</th></tr></thead><tbody><tr v-for="user in members" :key="user.userId"><td><span class="cell-ellipsis">{{ user.account }}</span></td><td><span class="cell-ellipsis">{{ user.displayName }}</span></td><td><span class="role-cell-text" tabindex="0" @mouseenter="showRoleTooltip($event, user.roleNames)" @mouseleave="hideRoleTooltip" @focus="showRoleTooltip($event, user.roleNames)" @blur="hideRoleTooltip"><template v-if="user.roleNames.length"><span v-for="roleName in user.roleNames" :key="roleName" class="role-tag">{{ roleName }}</span></template><span v-else class="role-empty">未分配</span></span></td><td>{{ status(user) }}</td><td><span class="cell-ellipsis">{{ dataLabel(user) }}</span></td></tr></tbody></table><div v-if="membersLoading" class="table-loading" role="status"><span class="table-loading-spinner" aria-hidden="true" /><span>正在加载成员…</span></div><div v-else-if="!members.length" class="a-empty">该角色下暂无用户</div></div><div class="admin-pagination"><button class="a-button" :disabled="membersLoading || memberPage <= 1" @click="memberPage--">上一页</button><span>第 {{ memberPage }} 页</span><button class="a-button" :disabled="membersLoading || memberPage * 50 >= memberTotal" @click="memberPage++">下一页</button></div></div>
    </div>
  </section>
  <Transition name="app-dialog" appear>
  <div v-if="modal" v-show="!roleToggleTarget" class="a-modal-backdrop" @click.self="!busy && (modal = null)"><div class="a-modal" role="dialog" aria-modal="true"><header><h2>{{ modal === 'user' ? (editingUser ? '编辑用户' : '新增本地账号') : (editingRole ? '编辑角色' : '新增角色') }}</h2><AdminDialogCloseButton :disabled="busy" @click="modal = null" /></header>
    <div v-if="modal === 'user'" class="modal-body"><label>工号<input v-model="userDraft.account" class="a-input" :disabled="!!editingUser" /></label><label>姓名<input v-model="userDraft.displayName" class="a-input" :disabled="!!editingUser" /></label><small v-if="editingUser?.iamSubjectId" class="a-note">工号、姓名及状态由 IAM 维护；此处可调整角色和到期时间。</small><label v-if="!editingUser">账号类型<select v-model="userDraft.accountType"><option value="personal">个人账号</option><option value="shared">共享账号</option></select></label><label v-if="!editingUser">初始密码（可选，8–128 个字符）<input v-model="userDraft.initialPassword" class="a-input" type="password" autocomplete="new-password" :disabled="busy" /></label><label v-if="!editingUser">确认初始密码<input v-model="userDraft.confirmPassword" class="a-input" type="password" autocomplete="new-password" :disabled="busy" /></label><label>到期时间（不填则不限）<input v-model="userDraft.expiresAt" type="datetime-local" class="a-input" /></label><div>角色</div><div class="role-check-list"><label v-for="role in roles.filter((item) => item.enabled || userDraft.roleIds.includes(item.roleId))" :key="role.roleId" class="inline"><input v-model="userDraft.roleIds" type="checkbox" :value="role.roleId" />{{ role.name }}</label></div><label v-if="editingUser && !editingUser.iamSubjectId" class="inline"><input v-model="userDraft.localEnabled" type="checkbox" />本地启用</label><small v-if="editingUser && !editingUser.iamSubjectId" class="a-note">密码不在此处修改，请使用列表中的「重置密码」。</small><small v-if="!editingUser" class="a-note">新账号未设置数据权限时，全部可见；创建后需由管理员配置。不填初始密码时，账号创建后需先设置密码才能登录。</small></div>
    <div v-else class="modal-body"><label>角色名称<input v-model="roleDraft.name" class="a-input" /></label><label>描述<input v-model="roleDraft.description" class="a-input" /></label><label v-if="editingRole" class="inline"><input v-model="roleDraft.enabled" type="checkbox" />启用角色</label></div><footer><button class="a-button" :disabled="busy" @click="modal = null">取消</button><button class="a-button primary" :aria-busy="busy" :disabled="busy" @click="modal === 'user' ? saveUser() : saveRole()">保存</button></footer></div></div>
  </Transition>
  <Transition name="app-dialog" appear>
  <div v-if="passwordTarget" class="a-modal-backdrop" @click.self="closePassword"><div class="a-modal" role="dialog" aria-modal="true"><header><h2>{{ passwordMetadata?.passwordConfigured ? '重置密码' : '设置密码' }}</h2><AdminDialogCloseButton :disabled="passwordBusy" @click="closePassword" /></header>
    <div class="modal-body"><p class="a-note">账号：{{ passwordTarget.displayName }}（{{ passwordTarget.account }}）</p><p v-if="passwordLoading" class="a-note">正在读取密码版本…</p><template v-else><label>新密码<input v-model="passwordDraft.password" class="a-input" type="password" autocomplete="new-password" :disabled="passwordBusy" /></label><label>确认新密码<input v-model="passwordDraft.confirm" class="a-input" type="password" autocomplete="new-password" :disabled="passwordBusy" @keyup.enter="savePassword" /></label><small class="a-note">设置后该账号的全部旧登录立即失效；密码须为 8–128 个字符。</small><p v-if="passwordError" class="a-note" role="alert">{{ passwordError }}</p></template></div>
    <footer><button class="a-button" :disabled="passwordBusy" @click="closePassword">取消</button><button class="a-button primary" :aria-busy="passwordBusy" :disabled="passwordBusy || passwordLoading || !passwordEtag" @click="savePassword">保存</button></footer></div></div>
  </Transition>
  <AdminConfirmDialog v-if="roleToggleTarget" :title="`确认${roleToggleTarget.enabled ? '停用' : '启用'}角色`" :message="`确定${roleToggleTarget.enabled ? '停用' : '启用'}角色「${roleToggleTarget.name}」吗？`" :description="roleToggleTarget.enabled ? '停用后，该角色的权限将不再生效。' : '启用后，该角色的权限将重新生效。'" :confirm-text="`确认${roleToggleTarget.enabled ? '停用' : '启用'}`" :pending="busy" @cancel="closeRoleToggle" @confirm="confirmRoleToggle" />
  <AdminConfirmDialog v-if="deleteTarget" :title="deleteTarget.kind === 'user' ? '确认删除用户' : '确认删除角色'" :message="deleteMessage" :description="deleteDescription" confirm-text="确认删除" :pending="busy" danger @cancel="closeDelete" @confirm="confirmDelete" />
  <Teleport to="body"><div v-if="roleTooltip" class="admin-role-tooltip" role="tooltip" :class="{ 'is-above': roleTooltip.above }" :style="{ left: `${roleTooltip.left}px`, top: `${roleTooltip.top}px` }" @mouseenter="keepRoleTooltip" @mouseleave="hideRoleTooltip"><span v-for="roleName in roleTooltip.text.split('、')" :key="roleName" class="role-tag">{{ roleName }}</span></div></Teleport>
  </div>
</template>
<style scoped>
.admin-users-page{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0;overflow:hidden}
.admin-users-page>.a-tabs{flex:none;padding-top:8px;background:var(--a-bg)}
.users-workspace{display:grid;grid-template-columns:240px minmax(0,1fr);grid-template-rows:minmax(0,1fr);flex:1;min-height:0;border:1px solid var(--a-border);border-radius:8px;background:var(--a-surface);overflow:hidden}
.user-source-pane{display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--a-border);overflow:hidden}
.user-source-pane>.a-list-head{flex:none}
.user-source-scroll{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain}
.role-panel{flex:1;min-height:0}
.role-panel>.a-split{height:100%;min-height:0;overflow:hidden}
.role-panel .a-list-pane{display:flex;flex-direction:column;min-height:0;overflow:hidden}
.role-panel .a-list-head,.role-search{flex:none}
.role-list-scroll{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain}
.admin-users-page .a-detail-pane{display:flex;flex-direction:column;min-height:0;overflow:hidden}
.users-workspace .a-detail-pane{padding-bottom:0}
.role-panel .a-detail-pane{padding-bottom:0}
.admin-users-page .a-detail-pane>.a-toolbar,.admin-users-page .admin-pagination,.role-panel .role-info{flex:none}
.admin-users-page .a-table-scroll{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain}
.admin-users-page .a-table-scroll th{position:sticky;top:0;z-index:2;background:var(--a-surface2)}
.user-source-scroll::-webkit-scrollbar,.role-list-scroll::-webkit-scrollbar{width:8px}
.user-source-scroll::-webkit-scrollbar-thumb,.role-list-scroll::-webkit-scrollbar-thumb{border-radius:4px;background:#53657d}
.role-panel .role-info{margin:0 0 18px;padding:12px 0;border-bottom:1px solid var(--a-border)}
.role-search{display:block;width:calc(100% - 16px);margin:0 8px 10px}
.role-check-list{display:grid;gap:8px;max-height:180px;overflow:auto;padding:12px;border:1px solid var(--a-border);border-radius:6px;background:var(--a-surface2)}
@media(max-width:800px){.users-workspace{grid-template-columns:1fr;grid-template-rows:auto minmax(0,1fr)}.user-source-pane{border-right:0;border-bottom:1px solid var(--a-border);max-height:160px}.role-panel>.a-split{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,35%) minmax(0,1fr)}.role-panel .a-list-pane{border-right:0;border-bottom:1px solid var(--a-border)}}
.users-table{min-width:1040px;table-layout:fixed}.users-table th:nth-child(1){width:110px}.users-table th:nth-child(2){width:120px}.users-table th:nth-child(3){width:190px}.users-table th:nth-child(4){width:95px}.users-table th:nth-child(5){width:85px}.users-table th:nth-child(6){width:155px}.users-table th:nth-child(7){width:285px}.members-table{min-width:760px;table-layout:fixed}.members-table th:nth-child(1){width:120px}.members-table th:nth-child(2){width:140px}.members-table th:nth-child(3){width:220px}.members-table th:nth-child(4){width:90px}.members-table th:nth-child(5){width:190px}.cell-ellipsis,.role-cell-text{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.role-cell-text{cursor:help}.role-tag{display:inline-block;max-width:140px;margin:0 5px 2px 0;padding:2px 7px;border:1px solid #36506e;border-radius:4px;background:#23364d;color:#9cc7ff;font-size:11px;line-height:1.35;vertical-align:middle;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.role-empty{color:var(--a-faint)}.loading-table{position:relative;min-height:150px}.table-loading{position:absolute;top:0;right:0;bottom:0;left:0;z-index:2;display:flex;align-items:center;justify-content:center;gap:9px;background:rgba(13,18,26,.72);color:var(--a-muted);font-size:12px}.table-loading-spinner{display:inline-block;width:16px;height:16px;border:2px solid #52647d;border-top-color:#66a7ff;border-radius:50%;animation:admin-spin .8s linear infinite}.list-loading{display:flex;align-items:center;gap:8px;padding:14px 12px;color:var(--a-faint);font-size:12px}@keyframes admin-spin{to{transform:rotate(360deg)}}.admin-role-tooltip{position:fixed;z-index:1000;width:max-content;max-width:min(560px,calc(100vw - 24px));max-height:min(480px,calc(100vh - 32px));overflow-x:hidden;overflow-y:auto;padding:8px 11px;border:1px solid #3b4a60;border-radius:4px;background:#202b3a;color:#edf2f7;box-shadow:0 6px 18px #0008;font-size:12px;line-height:1.45;white-space:normal;overflow-wrap:anywhere;pointer-events:auto}.admin-role-tooltip .role-tag{box-sizing:border-box;max-width:100%;overflow:visible;text-overflow:clip;white-space:normal;overflow-wrap:anywhere}.admin-role-tooltip::-webkit-scrollbar{width:8px}.admin-role-tooltip::-webkit-scrollbar-thumb{border-radius:4px;background:#53657d}.admin-role-tooltip.is-above{transform:translateY(-100%)}.role-panel{border:1px solid var(--a-border);border-radius:8px;background:var(--a-surface);overflow:hidden}.role-toolbar,.role-info{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 16px;border-bottom:1px solid var(--a-border)}.role-info>div{display:flex;align-items:center;gap:12px}.role-panel .a-split{border:0;border-radius:0}.admin-pagination{display:flex;align-items:center;justify-content:flex-end;gap:12px;padding:12px}.a-link:disabled{opacity:.5;cursor:not-allowed}@media(max-width:700px){.role-info,.role-toolbar{flex-wrap:wrap}}
@media(max-width:900px){.users-table th:first-child,.users-table td:first-child,.users-table th:nth-child(2),.users-table td:nth-child(2),.members-table th:first-child,.members-table td:first-child,.members-table th:nth-child(2),.members-table td:nth-child(2){position:sticky;z-index:1;background:var(--a-surface)}.users-table th:first-child,.users-table td:first-child,.members-table th:first-child,.members-table td:first-child{left:0}.users-table th:nth-child(2),.users-table td:nth-child(2){left:110px}.members-table th:nth-child(2),.members-table td:nth-child(2){left:120px}.users-table th:nth-child(2),.users-table td:nth-child(2),.members-table th:nth-child(2),.members-table td:nth-child(2){box-shadow:1px 0 0 var(--a-border)}.users-table th:first-child,.users-table th:nth-child(2),.members-table th:first-child,.members-table th:nth-child(2){z-index:2;background:var(--a-surface2)}.users-table tbody tr:hover td:nth-child(-n+2),.members-table tbody tr:hover td:nth-child(-n+2){background:#1c2634}}
</style>
