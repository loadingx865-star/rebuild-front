<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import AdminConfirmDialog from './AdminConfirmDialog.vue'
import { EQUIPMENT_DEPARTMENT_LABELS } from '@/api/kbn09EquipmentMaintenancePortal'
import { adminDashboardName, mergedPortalBoardPair, MERGED_PORTAL_BOARD_ANCHOR, MERGED_PORTAL_BOARD_CODES, MERGED_PORTAL_BOARD_NAME } from '@/config/adminDashboardCodes'
import { useMessage } from '@/composables/useMessage'
import AdminSearchInput from '@/components/common/AdminSearchInput.vue'
import { listAdminRoles, listAdminDirectories, listPermissionPoints, getRoleGrants, putRoleGrants, listDataPermissionUsers, getUserDataPermissions, getScopeDimensions, getScopeDimensionHierarchy, refreshScopeDimensions, putUserDataPermission, clearUserDataPermission, type AdminDirectory, type DataPermissionDashboard, type DataPermissionUser, type PermissionPoint, type Role, type RoleGrants, type ScopeDimensions, type ScopeDimensionHierarchy, type UserScopePayload } from '@/api/admin'

const tab = ref<'catalog' | 'data' | 'system'>('catalog')
const roles = ref<Role[]>([])
const directories = ref<AdminDirectory[]>([])
const roleKeyword = ref('')
const visibleRoles = computed(() => roles.value.filter((role) => role.name.toLowerCase().includes(roleKeyword.value.trim().toLowerCase())))
const points = ref<PermissionPoint[]>([])
const selectedRoleId = ref('')
const selectedRole = computed(() => roles.value.find((role) => role.roleId === selectedRoleId.value))
const grants = ref<RoleGrants | null>(null)
const originalGrants = ref('')
const systemPoints = computed(() => points.value.filter((point) => point.group === 'admin'))
const allDashboardPoint = computed(() => points.value.find((point) => point.key === 'dashboard:view:all'))
const directoryName = (id: string) => directories.value.find((directory) => directory.directoryId === id)?.name ?? id
const canCreate = (code: string) => points.value.some((point) => point.key === `dashboard:create:${code}`)
const canEdit = (code: string) => points.value.some((point) => point.key === `dashboard:edit:${code}`)
const users = ref<DataPermissionUser[]>([])
const userTotal = ref(0)
const userPage = ref(1)
const userKeyword = ref('')
const roleFilter = ref('')
const selectedUserId = ref('')
const boards = ref<DataPermissionDashboard[]>([])
/** 左栏选中项：普通看板=1 个 code，合并行=贴片头+吸嘴两个 code（锚点=吸嘴）。 */
const selectedEntryKey = ref('')
const dictionary = ref<ScopeDimensions | null>(null)
const dictionaryUnavailable = ref(false)
/**
 * 上下级级联视图（按看板取）。可用时，上级已选值会把下级候选收窄到"同一条已发布路由里出现过"的值；
 * 不可用（未覆盖/503/请求失败）时退回今日的平铺行为，不白屏也不禁用整页。
 */
const hierarchy = ref<ScopeDimensionHierarchy | null>(null)
const hierarchyLoading = ref(false)
const hierarchyError = ref('')
const mappingUnavailable = computed(() => hierarchy.value?.available === false)
const selectedValues = ref<Record<string, { code: string; label: string }[]>>({})
const clearTarget = ref<{ userId: string; userLabel: string; boardName: string; codes: string[] } | null>(null)
const busy = ref(false)
const rolesLoading = ref(false)
const pointsLoading = ref(false)
const grantsLoading = ref(false)
const usersLoading = ref(false)
const boardsLoading = ref(false)
const dictionaryLoading = ref(false)
const { showMessage } = useMessage()
const contractError = ref('')
let userSequence = 0
let boardSequence = 0
let grantSequence = 0
const showError = (response: { message: string; errorCode?: string; traceId?: string },
  unavailableMessage = '数据范围功能未就绪（后端未配置映射）') => {
  showMessage(response.errorCode === 'SCOPE_MAPPING_UNAVAILABLE' ? unavailableMessage : response.message || '操作失败，请稍后重试', 'error')
  if (response.traceId) console.error('管理接口 traceId:', response.traceId)
}
const displayBoard = (board: DataPermissionDashboard) => board.displayName || adminDashboardName(board.dashboardCode)

/**
 * 数据权限左栏条目：「贴片头-吸嘴看板」在后端是两个 code、在门户里是 1 个入口，所以这里渲染成 1 条。
 * 选中/详情/保存/清除都作用于**锚点（吸嘴）**的 code（门户入口的数据来源）；写库时两个 code 用同一 payload 一起写。
 */
interface BoardEntry { key: string; name: string; codes: string[]; anchor: DataPermissionDashboard; configured: boolean; split: boolean }
const boardEntries = computed<BoardEntry[]>(() => {
  const pair = mergedPortalBoardPair(boards.value)
  const entries: BoardEntry[] = []
  for (const board of boards.value) {
    if (pair) {
      if (board.dashboardCode === pair.sibling.dashboardCode) continue
      if (board.dashboardCode === pair.anchor.dashboardCode) {
        const both = [board, pair.sibling]
        // 两个 code 都配置了才显示「已配置」；不一致时用既有 a-tag 提示「部分配置」。
        const configured = both.every((item) => item.configured)
        entries.push({ key: MERGED_PORTAL_BOARD_NAME, name: MERGED_PORTAL_BOARD_NAME, codes: both.map((item) => item.dashboardCode), anchor: board, configured, split: both.some((item) => item.configured) && !configured })
        continue
      }
    }
    entries.push({ key: board.dashboardCode, name: displayBoard(board), codes: [board.dashboardCode], anchor: board, configured: board.configured, split: false })
  }
  return entries
})
const selectedEntry = computed(() => boardEntries.value.find((entry) => entry.key === selectedEntryKey.value))
const selectedBoardCode = computed(() => selectedEntry.value?.anchor.dashboardCode ?? '')
const selectedBoard = computed(() => selectedEntry.value?.anchor)

// 门户里「贴片头-吸嘴看板」是**一个入口**，后端却是两个看板 code。合并规则（含锚点=吸嘴、分叉容错）
// 统一由 `adminDashboardCodes.ts` 作为单一真源提供，本页不再自维护常量。
type GrantBoard = RoleGrants['directories'][number]['dashboards'][number]
type GrantDirectory = RoleGrants['directories'][number]
type GrantKey = 'view' | 'create' | 'edit'
interface MatrixRow { key: string; name: string; boards: GrantBoard[] }
interface MatrixGroup { directory: GrantDirectory; rows: MatrixRow[]; selected: number }
/** 两个 code 都存在时才合并；只存在一个时按普通行展示，避免任何授权行被隐藏而无法修改。 */
const mergedBoards = computed<GrantBoard[] | null>(() => {
  const pair = mergedPortalBoardPair(grants.value?.directories.flatMap((directory) => directory.dashboards) ?? [])
  return pair ? [pair.anchor, pair.sibling] : null
})
function buildRows(directory: GrantDirectory): MatrixRow[] {
  const pair = mergedBoards.value
  const rows: MatrixRow[] = []
  for (const board of directory.dashboards) {
    if (pair) {
      if (board.dashboardCode === MERGED_PORTAL_BOARD_ANCHOR) { rows.push({ key: MERGED_PORTAL_BOARD_NAME, name: MERGED_PORTAL_BOARD_NAME, boards: pair }); continue }
      if (board.dashboardCode === MERGED_PORTAL_BOARD_CODES[0]) continue
    }
    rows.push({ key: board.dashboardCode, name: adminDashboardName(board.dashboardCode), boards: [board] })
  }
  return rows
}
const rowState = (row: MatrixRow, key: GrantKey) => {
  const values = row.boards.map((board) => board[key])
  return { all: values.every(Boolean), split: values.some(Boolean) && !values.every(Boolean) }
}
/** 任一维度分叉（含查看）即提示「部分授权」；查看维度分叉同时把勾选框置为 indeterminate。 */
const rowSplit = (row: MatrixRow) => (['view', 'create', 'edit'] as GrantKey[]).some((key) => rowState(row, key).split)
const rowHasExtra = (row: MatrixRow, key: 'create' | 'edit') => row.boards.some((board) => (key === 'create' ? canCreate : canEdit)(board.dashboardCode))
// 「已选 n/m」按**实际渲染出来的行**计算：合并行只代表一行，且仅当两个 code 都授权（勾选框实际为勾选态）时计为已选。
const matrixGroups = computed<MatrixGroup[]>(() => (grants.value?.directories ?? []).map((directory) => {
  const rows = buildRows(directory)
  return { directory, rows, selected: rows.filter((row) => rowState(row, 'view').all).length }
}))
function aggregate(directory: GrantDirectory) {
  directory.view = directory.dashboards.some((board) => board.view)
  directory.edit = directory.dashboards.some((board) => board.create || board.edit)
}
/** 目录级聚合值只用于提交载荷（保持既有契约）；展示（表头勾选/计数）一律按渲染出来的行计算。 */
function refreshAggregates() { grants.value?.directories.forEach(aggregate) }
function setRowView(row: MatrixRow, checked: boolean) {
  row.boards.forEach((board) => { board.view = checked; if (!checked) { board.create = false; board.edit = false } })
  refreshAggregates()
}
function setRowExtra(row: MatrixRow, key: 'create' | 'edit', checked: boolean) {
  row.boards.forEach((board) => { board[key] = checked; if (checked) board.view = true })
  refreshAggregates()
}
function setDirectory(directory: GrantDirectory, checked: boolean) {
  // 只作用于该目录下**渲染出来的行**：被合并行代表的另一个 code 不会被目录级勾选漏掉或重复改。
  buildRows(directory).forEach((row) => row.boards.forEach((board) => { board.view = checked; if (!checked) { board.create = false; board.edit = false } }))
  refreshAggregates()
}
async function loadRoles() {
  rolesLoading.value = true
  try {
    const response = await listAdminRoles()
    if (!response.success || !response.data) return showError(response)
    roles.value = response.data
    if (!roles.value.some((role) => role.roleId === selectedRoleId.value)) selectedRoleId.value = roles.value[0]?.roleId ?? ''
  } finally { rolesLoading.value = false }
}
async function loadDirectories() {
  const response = await listAdminDirectories()
  if (response.success && response.data) directories.value = response.data
  else showError(response)
}
async function loadPoints() {
  pointsLoading.value = true
  try {
    const response = await listPermissionPoints()
    if (!response.success || !response.data) return showError(response)
    if (response.data.some((point) => !['view', 'create', 'edit', 'admin'].includes(point.group))) { contractError.value = '权限点分组与前端契约不一致'; showMessage(contractError.value, 'error'); points.value = []; grants.value = null; return }
    points.value = response.data
  } finally { pointsLoading.value = false }
}
async function loadGrants() {
  const id = ++grantSequence
  grants.value = null
  if (!selectedRoleId.value) { grantsLoading.value = false; return }
  const roleId = selectedRoleId.value
  grantsLoading.value = true
  try {
    const response = await getRoleGrants(roleId)
    if (id !== grantSequence) return
    if (!response.success || !response.data) return showError(response)
    grants.value = response.data; originalGrants.value = JSON.stringify(response.data)
  } finally { if (id === grantSequence) grantsLoading.value = false }
}
async function saveGrants() {
  if (!grants.value || !selectedRoleId.value || busy.value) return
  busy.value = true
  const response = await putRoleGrants(selectedRoleId.value, grants.value)
  busy.value = false
  if (!response.success) { showError(response); if (response.code === 409) await loadGrants(); return }
  showMessage('角色授权已保存', 'success'); await Promise.all([loadGrants(), loadRoles()])
}
function cancelGrants() { if (originalGrants.value) grants.value = JSON.parse(originalGrants.value) as RoleGrants }
async function loadUsers() {
  const id = ++userSequence
  usersLoading.value = true
  try {
    const response = await listDataPermissionUsers({ roleId: roleFilter.value || undefined, keyword: userKeyword.value.trim(), page: userPage.value, size: 50 })
    if (id !== userSequence) return
    if (!response.success || !response.data) return showError(response)
    users.value = response.data.items; userTotal.value = response.data.total
    if (!users.value.some((user) => user.userId === selectedUserId.value)) selectedUserId.value = users.value[0]?.userId ?? ''
  } finally { if (id === userSequence) usersLoading.value = false }
}
async function loadBoards() {
  const id = ++boardSequence
  boards.value = []
  if (!selectedUserId.value) { selectedEntryKey.value = ''; boardsLoading.value = false; return }
  boardsLoading.value = true
  try {
    const response = await getUserDataPermissions(selectedUserId.value)
    if (id !== boardSequence) return
    if (!response.success || !response.data) return showError(response)
    boards.value = response.data.dashboards
    const entries = boardEntries.value
    if (!entries.some((entry) => entry.key === selectedEntryKey.value)) selectedEntryKey.value = entries[0]?.key ?? ''
  } finally { if (id === boardSequence) boardsLoading.value = false }
}
async function loadDictionary() {
  dictionaryLoading.value = true
  try {
    const response = await getScopeDimensions()
    dictionaryUnavailable.value = response.errorCode === 'SCOPE_MAPPING_UNAVAILABLE'
    if (!response.success || !response.data) return showError(response)
    dictionary.value = response.data
  } finally { dictionaryLoading.value = false }
}
/** 级联数据是可选增强：失败只关闭收窄，不改变本页其它可用性。 */
async function loadHierarchy() {
  hierarchy.value = null
  hierarchyError.value = ''
  const code = selectedBoardCode.value
  if (!code) { hierarchyLoading.value = false; return }
  hierarchyLoading.value = true
  try {
    const response = await getScopeDimensionHierarchy(code)
    if (selectedBoardCode.value !== code) return
    if (!response.success || !response.data) {
      hierarchyError.value = response.message || '看板映射读取失败，请刷新可选值'
      return
    }
    // 保留 available=false 的响应，供页面明确提示该看板未配置映射；不能把“无映射”伪装成全量。
    hierarchy.value = response.data
    pruneUnreachable()
  } finally {
    if (selectedBoardCode.value === code) hierarchyLoading.value = false
  }
}
const cascadeCombinations = computed<Record<string, string>[]>(() => hierarchy.value?.combinations ?? [])
const cascadeActive = computed(() => cascadeCombinations.value.length > 0)
/** 有映射时只展示该看板声明的层级，避免把不支持 processSection 的看板也渲染成可勾选。 */
const displayedLevels = computed(() => {
  // 读取中/读取失败/无映射时不要退回全局大字典：既会生成上千个复选框，也会把别的看板的值混进来。
  if (hierarchyLoading.value || !hierarchy.value?.available) return []
  const levels = dictionary.value?.levels ?? []
  const allowed = new Set(hierarchy.value.levels)
  return levels.filter((level) => allowed.has(level.level))
})
/** 权限字段标签跟看板实际筛选口径一致，而不是后端通用层级名。 */
const LEVEL_LABELS_BY_BOARD: Record<string, Record<string, string>> = {
  CONTROL_CENTER_GENERAL: { department: '账套' },
  CONTROL_CENTER_HMI: { department: '账套' },
  ZERO_DEFECT: { accountSet: '账套', department: '制造部', workshop: '生产车间', line: '线体' },
  ZERO_DEFECT_STAFF_QUALIFICATION: { accountSet: '账套', department: '制造部', workshop: '生产车间', line: '线体' },
  KEY_POSITION_ATTENDANCE: { accountSet: '账套', department: '制造部', workshop: '车间', processSection: '制程段', line: '线体' },
  FEEDER_MAINTENANCE_WARNING: { accountSet: '账套', department: '制造部/部门', workshop: '车间' },
  HMI_WORK_ORDER_WIP: { department: '账套', workshop: '车间', processSection: '制程段', line: '线体' },
  SMT_MATERIAL_DEDUCTION: { department: '账套', line: '线体' },
  PRODUCTION_PROCESS_WIP: { department: '账套', workshop: '车间', processSection: '制程段', line: '线体' },
  SMT_PASTE_HEAD_USAGE: { department: '账套', workshop: '制造部' },
  SMT_SUCTION_NOZZLE_USAGE: { department: '账套', workshop: '制造部' },
  STENCIL_STATUS: { department: '账套', line: '线体' },
  BOARD_TEST_STATUS_MONITOR: { department: '账套', workshop: '车间', processSection: '制造部', line: '线体' },
  SMT_MAINBOARD_REPAIR: { department: '账套', workshop: '车间' },
  SMT_REPAIR_WORK_ORDER: { department: '账套', workshop: '车间' },
  HMI_LINE_DASHBOARD: { department: '账套', workshop: '车间', line: '线体' },
  LINE_DASHBOARD_GENERAL: { department: '账套', workshop: '车间', line: '线体' },
}
/** 业务可读中文；只改展示名，不改提交的 code，权限匹配仍使用原值。 */
const PERMISSION_VALUE_LABELS: Record<string, string> = {
  hz: '惠州',
  nc: '南昌',
  lct_mes01: '惠州-制造-制造一部【二期4楼】',
  lct_mesprod: '惠州-制造-制造一部【二期2&3楼】',
  'oracle-hz-pu3l-meszb': '惠州-制造-制造一部【三期】',
  lct_messmt: '惠州-制造-制造三部【二期】',
  lct_mes3hsmt: '惠州-制造-制造三部【三期】',
  lct_mes05: '惠州-制造-制造五部',
  lct_mesae: '惠州-制造-汽车电子【三期】',
  'oracle-hz-mesae': '惠州-制造-汽车电子【三期】',
  lct_mesncsmt: '南昌-制造-制造一部',
  lct_mesnchw: '南昌-制造-制造二部',
  lct_mesnc: '南昌-制造-制造三部',
  'oracle-nc-xm-mesncmistb': '南昌-制造-制造三部',
  lct_mesncshr: '南昌-制造-制造五部',
  lct_mesncksg: '南昌-制造-制造六部',
  'oracle-nc-ssx-mesnc': '南昌-制造-制造六部',
  lct_mes3hzb: '惠州3号楼组包',
  'hz-md1': '惠州-制造-制造一部【二期4楼】',
  'hz-md2': '惠州-制造-制造二部',
  'hz-md3': '惠州-制造-制造三部【二期】',
  'hz-md5': '惠州-制造-制造五部',
  'hz-md6': '惠州-制造-制造六部',
  'hz-mu6': '惠州-制造-制造六部',
  'hz-qcdz': '惠州-制造-汽车电子【三期】',
  'nc-md1': '南昌-制造-制造一部',
  'nc-md1-2': '南昌-制造-制造一部二科',
  'nc-md2': '南昌-制造-制造二部',
  'nc-md3': '南昌-制造-制造三部',
  'nc-md6': '南昌-制造-制造六部',
  nc_md6: '南昌-制造-制造六部',
  'nc-mdz5': '南昌-制造-制造五部',
  ncline: '南昌线体',
  all_lines: '全部',
  all_segments: '全部',
  all: '全部',
  none: '未配置',
  dept: '部门',
}
const dictionaryLabelIndex = computed<Record<string, Map<string, string>>>(() => {
  const index: Record<string, Map<string, string>> = {}
  for (const level of dictionary.value?.levels ?? []) {
    const options = new Map<string, string>()
    for (const option of level.options) options.set(option.value, option.label)
    index[level.level] = options
  }
  return index
})
/**
 * KBN-08 制程段数字码 → 中文（后端 PROCESSSECTIONGROUP，TBLSYSPARAM PARAMALIAS 优先）。
 * 仅该板 `processSection` level 使用；口径与 `src/api/kbn01ProcessSections.ts` 一致，
 * 不放入 `PERMISSION_VALUE_LABELS`，避免影响其它看板/层级。
 */
const KBN08_PROCESS_SECTION_LABELS: Record<string, string> = {
  '0': '贴片',
  '1': '板测',
  '2': '预组',
  '3': '组装',
  '4': '二检',
  '5': '老化',
  '6': '包装',
  '7': '入库',
}
const dictionaryOptionLabel = (level: string, code: string): string => {
  if (level === 'processSection' && selectedBoardCode.value === 'KEY_POSITION_ATTENDANCE') {
    const section = KBN08_PROCESS_SECTION_LABELS[code.trim()]
    if (section) return section
  }
  // KBN-09 的 hierarchy department 值是 AMS 制造部编号，后端标签仍是机器码；
  // 复用 C# EquipmtMaintDal.GetDepartmentNameByID 的前端基线映射，未知编号回退原 code。
  if (level === 'department' && selectedBoardCode.value === 'EQUIPMENT_MAINTENANCE') {
    const department = EQUIPMENT_DEPARTMENT_LABELS[code.trim()]
    if (department) return department
  }
  if (level === 'base' && (code === 'HZ' || code === 'NC')) return PERMISSION_VALUE_LABELS[code.toLowerCase()]!
  const mapped = PERMISSION_VALUE_LABELS[code.trim().toLowerCase()]
  if (mapped) return mapped
  return dictionaryLabelIndex.value[level]?.get(code) ?? code
}
/** 一个中文选项可对应多个历史 code；选中时把这些 code 一起提交。 */
interface PermissionOption { label: string; values: string[] }

function groupOptionValues(
  entries: { label: string; value: string }[],
): PermissionOption[] {
  const grouped = new Map<string, PermissionOption>()
  for (const entry of entries) {
    const option = grouped.get(entry.label) ?? { label: entry.label, values: [] }
    grouped.set(entry.label, option)
    if (!option.values.includes(entry.value)) option.values.push(entry.value)
  }
  return [...grouped.values()].sort((left, right) => left.label.localeCompare(right.label, 'zh-CN'))
}

/** 有 hierarchy 时按该看板实际可达组合收窄候选，避免把其它看板的值混进来。 */
const boardOptions = computed<Record<string, PermissionOption[]>>(() => {
  const hierarchyValue = hierarchy.value
  if (!hierarchyValue?.available) return {}
  const collected = new Map<string, Map<string, PermissionOption>>()
  for (const combination of hierarchyValue.combinations) {
    for (const [level, code] of Object.entries(combination)) {
      if (!code || /^__.*__$/.test(code)) continue
      const options = collected.get(level) ?? new Map<string, PermissionOption>()
      collected.set(level, options)
      const label = dictionaryOptionLabel(level, code)
      const option = options.get(label) ?? { label, values: [] }
      options.set(label, option)
      if (!option.values.includes(code)) option.values.push(code)
    }
  }
  // KBN-10 路由把账套和制造部都写在 workshop 字段；账套值已在“账套”字段出现，
  // 从“制造部”移除，避免同一账套在制造部下拉里重复出现。
  const removeDepartmentCodesFrom = (level: string) => {
    const departments = collected.get('department')
    const target = collected.get(level)
    if (!departments || !target) return
    const departmentCodes = new Set([...departments.values()].flatMap((option) => option.values))
    for (const [label, option] of [...target]) {
      option.values = option.values.filter((code) => !departmentCodes.has(code))
      if (!option.values.length) target.delete(label)
    }
  }
  // 这些看板的路由把账套值也写进了制造部/车间字段；账套已在“账套”字段单独提供。
  if (selectedBoardCode.value === 'SMT_PASTE_HEAD_USAGE'
    || selectedBoardCode.value === 'SMT_SUCTION_NOZZLE_USAGE') removeDepartmentCodesFrom('workshop')
  if (selectedBoardCode.value === 'BOARD_TEST_STATUS_MONITOR') removeDepartmentCodesFrom('processSection')
  return Object.fromEntries([...collected.entries()].map(([level, options]) => [
    level,
    [...options.values()].sort((left, right) => left.label.localeCompare(right.label, 'zh-CN')),
  ]))
})
const fallbackOptions = (level: string): PermissionOption[] => {
  const raw = dictionary.value?.levels.find((item) => item.level === level)?.options ?? []
  return groupOptionValues(raw.map((option) => ({ value: option.value, label: dictionaryOptionLabel(level, option.value) })))
}
const levelSearch = reactive<Record<string, string>>({})
const levelLimit = reactive<Record<string, number>>({})
const OPTION_RENDER_LIMIT = 100
const levelLimitValue = (level: string): number => levelLimit[level] ?? OPTION_RENDER_LIMIT
const filteredOptions = (level: string): PermissionOption[] => {
  const all = optionsFor(level)
  const query = (levelSearch[level] ?? '').trim().toLowerCase()
  return query ? all.filter((option) => option.label.toLowerCase().includes(query)) : all
}
function updateLevelSearch(level: string, value: string): void {
  levelSearch[level] = value
  levelLimit[level] = OPTION_RENDER_LIMIT
}
const levelLabel = (level: { level: string; label: string }) =>
  LEVEL_LABELS_BY_BOARD[selectedBoardCode.value]?.[level.level] ?? level.label
/** 某条组合是否与"除本层外"的已选值一致；组合缺少某个已选层级＝该路由不覆盖它，不算匹配。 */
function combinationMatches(combination: Record<string, string>, excludeLevel: string): boolean {
  return Object.entries(selectedValues.value).every(([level, values]) =>
    level === excludeLevel || !values.length || values.some((value) => combination[level] === value.code))
}
/** 本级实际可选的候选值：级联不可用时就是字典里的全部候选。 */
function optionsFor(level: string): PermissionOption[] {
  const options = boardOptions.value[level] ?? fallbackOptions(level)
  if (!cascadeActive.value) return options
  const allowed = new Set<string>()
  for (const combination of cascadeCombinations.value) {
    if (!combinationMatches(combination, level)) continue
    const value = combination[level]
    if (value) allowed.add(value)
  }
  return options
    .map((option) => ({ ...option, values: option.values.filter((code) => allowed.has(code)) }))
    .filter((option) => option.values.length > 0)
}
/** 收窄后被排除的已选值必须一并移除，否则保存时提交的正是被挡住的不可达组合。 */
function pruneUnreachable() {
  if (!cascadeActive.value) return
  const next: Record<string, { code: string; label: string }[]> = {}
  for (const [level, values] of Object.entries(selectedValues.value)) {
    const allowed = new Set(optionsFor(level).flatMap((option) => option.values))
    next[level] = values.filter((value) => allowed.has(value.code))
  }
  selectedValues.value = next
}
async function refreshDictionary() {
  busy.value = true; dictionaryLoading.value = true
  try {
    const response = await refreshScopeDimensions()
    dictionaryUnavailable.value = response.errorCode === 'SCOPE_MAPPING_UNAVAILABLE'
    if (!response.success || !response.data) return showError(response)
    dictionary.value = response.data; showMessage('可选值已更新', 'success')
    await loadHierarchy()
  } finally { busy.value = false; dictionaryLoading.value = false }
}
function selectBoardValues() {
  selectedValues.value = Object.fromEntries((selectedBoard.value?.dimensions ?? []).map((dimension) => [dimension.level, dimension.values.map((value) => ({ ...value }))]))
}
function selectedCodeSet(level: string): Set<string> {
  return new Set((selectedValues.value[level] ?? []).map((value) => value.code))
}
function hasOption(level: string, option: PermissionOption): boolean {
  const selected = selectedCodeSet(level)
  return option.values.every((code) => selected.has(code))
}
function partiallySelected(level: string, option: PermissionOption): boolean {
  const selected = selectedCodeSet(level)
  return option.values.some((code) => selected.has(code)) && !option.values.every((code) => selected.has(code))
}
function toggleOption(level: string, option: PermissionOption, checked: boolean) {
  const values = selectedValues.value[level] ?? []
  if (checked) {
    const existing = new Set(values.map((value) => value.code))
    const added = option.values.filter((code) => !existing.has(code))
      .map((code) => ({ code, label: option.label }))
    selectedValues.value = { ...selectedValues.value, [level]: [...values, ...added] }
  } else {
    const removed = new Set(option.values)
    selectedValues.value = { ...selectedValues.value, [level]: values.filter((value) => !removed.has(value.code)) }
  }
  pruneUnreachable()
}
function missingValues(level: string, options: PermissionOption[]) {
  const known = new Set(options.flatMap((option) => option.values))
  return (selectedValues.value[level] ?? []).filter((value) => !known.has(value.code))
}
/**
 * 候选上千时分页展示：默认最多 100 项；已选项优先显示，避免翻页后丢失选中状态。
 * “加载更多”每次增加 100 项，搜索时重置到第一页。
 */
function displayedOptions(level: string): PermissionOption[] {
  const filtered = filteredOptions(level)
  const limit = Math.max(levelLimitValue(level), 1)
  const selected = selectedCodeSet(level)
  const selectedOptions = filtered.filter((option) => option.values.some((code) => selected.has(code)))
  const result: PermissionOption[] = []
  const seen = new Set<string>()
  for (const option of [...selectedOptions, ...filtered]) {
    if (seen.has(option.label)) continue
    seen.add(option.label)
    result.push(option)
    if (result.length >= Math.max(limit, selectedOptions.length)) break
  }
  return result
}
function displayedOptionCount(level: string): number { return displayedOptions(level).length }
function filteredOptionCount(level: string): number { return filteredOptions(level).length }
function remainingOptionCount(level: string): number {
  return Math.max(0, filteredOptionCount(level) - displayedOptionCount(level))
}
function loadMoreOptions(level: string): void {
  levelLimit[level] = levelLimitValue(level) + OPTION_RENDER_LIMIT
}
function resetOptionPage(level: string): void { levelLimit[level] = OPTION_RENDER_LIMIT }
function hasLoadedMore(level: string): boolean { return levelLimitValue(level) > OPTION_RENDER_LIMIT }
/** 保存数据权限：先写锚点，再写贴片头（同一 payload），两个都成功才算成功；任一步失败按既有 showError 报错。 */
async function saveScope() {
  if (!selectedUserId.value || !selectedBoardCode.value || busy.value || hierarchyLoading.value
    || mappingUnavailable.value || hierarchyError.value || !hierarchy.value?.available) return
  const codes = selectedEntry.value?.codes ?? []
  const payload: UserScopePayload = { dimensions: Object.entries(selectedValues.value).filter(([, values]) => values.length).map(([level, values]) => ({ level, values })) }
  if (!payload.dimensions.length) { showMessage('请至少选择一个范围；恢复全部可见请使用“清除”', 'warning'); return }
  busy.value = true
  let failure: { message: string; errorCode?: string; traceId?: string } | null = null
  for (const code of codes) {
    const response = await putUserDataPermission(selectedUserId.value, code, payload)
    if (!response.success) { failure = response; break }
  }
  busy.value = false
  if (failure) return showError(failure, '当前看板未配置数据范围映射，无法保存')
  showMessage('数据权限已保存', 'success'); await Promise.all([loadBoards(), loadUsers()])
}
function clearScope() {
  const user = users.value.find((item) => item.userId === selectedUserId.value)
  const entry = selectedEntry.value
  if (!user || !entry || busy.value) return
  clearTarget.value = { userId: user.userId, userLabel: `${user.displayName}（${user.account}）`, boardName: entry.name, codes: [...entry.codes] }
}
function closeClearScope() { if (!busy.value) clearTarget.value = null }
/** 清除同样作用于两个 code（先锚点、后贴片头），使用确认时锁定的用户和看板。 */
async function confirmClearScope() {
  const target = clearTarget.value
  if (!target || busy.value) return
  busy.value = true
  try {
    for (const code of target.codes) {
      const response = await clearUserDataPermission(target.userId, code)
      if (!response.success) return showError(response)
    }
    clearTarget.value = null
    showMessage('已恢复全部可见', 'success')
    await Promise.all([loadBoards(), loadUsers()])
  } finally { busy.value = false }
}
watch(selectedRoleId, () => { void loadGrants() })
watch([roleFilter, userKeyword], () => { userPage.value = 1 })
watch([roleFilter, userKeyword, userPage], () => { void loadUsers() })
watch(selectedUserId, () => { void loadBoards() })
// 看板切换或看板列表刷新都会重载级联视图；两者合并在一个 watcher 里，避免重复请求。
watch([selectedBoardCode, boards], () => {
  for (const key of Object.keys(levelSearch)) delete levelSearch[key]
  for (const key of Object.keys(levelLimit)) delete levelLimit[key]
  selectBoardValues(); void loadHierarchy()
})
const dataTabLoaded = ref(false)
onMounted(() => { void loadRoles(); void loadDirectories(); void loadPoints() })
// 数据权限页的用户/字典只在首次切到该页签时加载，避免打开“目录权限”时也并发拉取大字典和用户列表。
watch(tab, (value) => {
  if (value !== 'data' || dataTabLoaded.value) return
  dataTabLoaded.value = true
  void loadUsers()
  void loadDictionary()
})
</script>

<template>
  <div v-if="!contractError" class="admin-permissions-page">
  <div class="a-tabs"><button :class="{ active: tab === 'catalog' }" @click="tab = 'catalog'">目录权限</button><button :class="{ active: tab === 'data' }" @click="tab = 'data'">数据权限</button><button :class="{ active: tab === 'system' }" @click="tab = 'system'">管理系统</button></div>
  <div v-if="tab === 'catalog' || tab === 'system'" class="a-split permission-split"><aside class="a-list-pane admin-loading-region" :aria-busy="rolesLoading"><AdminSearchInput v-model="roleKeyword" class="role-search" placeholder="搜索角色" aria-label="搜索角色" /><div class="permission-role-list"><button v-for="role in visibleRoles" :key="role.roleId" class="a-list-option" :class="{ active: selectedRoleId === role.roleId }" :disabled="rolesLoading" @click="selectedRoleId = role.roleId">{{ role.name }}<small>{{ role.userCount }} 人</small></button><div v-if="!rolesLoading && !visibleRoles.length" class="a-empty">没有匹配的角色</div></div><div v-if="rolesLoading" class="admin-loading-mask" role="status"><span class="admin-loading-spinner" aria-hidden="true" />正在加载角色…</div></aside>
    <div class="a-detail-pane admin-loading-region" :aria-busy="grantsLoading || pointsLoading"><div v-if="grants && !grantsLoading" class="permission-content"><div class="a-toolbar"><strong>{{ selectedRole?.name }} · {{ tab === 'catalog' ? '目录授权' : '管理系统权限' }}</strong><div><button class="a-button" :disabled="selectedRole?.builtin" @click="cancelGrants">撤销修改</button><button class="a-button primary" :disabled="selectedRole?.builtin || busy || !points.length" @click="saveGrants">保存授权</button></div></div>
      <div v-if="tab === 'catalog'" class="permission-content-scroll">
      <section v-if="allDashboardPoint" class="permission-section"><header>全部看板</header><div class="permission-check-grid"><label><input v-model="grants.systemPermissions" type="checkbox" :value="allDashboardPoint.key" :disabled="selectedRole?.builtin" />{{ allDashboardPoint.label }}</label></div></section>
      <section v-for="group in matrixGroups" :key="group.directory.directoryId" class="permission-section"><header><label><input type="checkbox" :checked="group.selected > 0" :disabled="selectedRole?.builtin" @change="setDirectory(group.directory, ($event.target as HTMLInputElement).checked)" />{{ directoryName(group.directory.directoryId) }}</label><span>已选 {{ group.selected }}/{{ group.rows.length }}</span></header>
        <div class="matrix-row matrix-head"><span>看板</span><span>查看</span><span>新增</span><span>修改/删除</span></div>
        <div v-for="row in group.rows" :key="row.key" class="matrix-row"><span>{{ row.name }} <span v-if="rowSplit(row)" class="a-tag">部分授权</span></span><label><input type="checkbox" :checked="rowState(row, 'view').all" :indeterminate="rowState(row, 'view').split" :disabled="selectedRole?.builtin" @change="setRowView(row, ($event.target as HTMLInputElement).checked)" /></label><label><input v-if="rowHasExtra(row, 'create')" type="checkbox" :checked="rowState(row, 'create').all" :indeterminate="rowState(row, 'create').split" :disabled="selectedRole?.builtin" @change="setRowExtra(row, 'create', ($event.target as HTMLInputElement).checked)" /><span v-else>—</span></label><label><input v-if="rowHasExtra(row, 'edit')" type="checkbox" :checked="rowState(row, 'edit').all" :indeterminate="rowState(row, 'edit').split" :disabled="selectedRole?.builtin" @change="setRowExtra(row, 'edit', ($event.target as HTMLInputElement).checked)" /><span v-else>—</span></label></div>
      </section></div><div v-else class="system-permission-content permission-content-scroll"><p class="a-note">仅展示后端已提供的管理权限点，未配置独立模块授权。</p><div class="permission-check-grid"><label v-for="point in systemPoints" :key="point.key"><input v-model="grants.systemPermissions" type="checkbox" :value="point.key" :disabled="selectedRole?.builtin" />{{ point.label }}</label><span v-if="!systemPoints.length" class="a-note">暂无可配置的管理系统权限点</span></div></div></div><div v-if="grantsLoading || pointsLoading" class="admin-loading-mask" role="status"><span class="admin-loading-spinner" aria-hidden="true" />正在加载权限列表…</div><div v-else-if="!grants" class="a-empty">暂无角色授权数据</div></div>
  </div>
  <div v-else-if="tab === 'data'" class="permission-data-card"><div class="permission-filter"><select v-model="roleFilter"><option value="">全部角色</option><option v-for="role in roles" :key="role.roleId" :value="role.roleId">{{ role.name }}</option></select><AdminSearchInput v-model="userKeyword" placeholder="搜索工号或姓名" aria-label="搜索工号或姓名" /><span class="a-note">可选值更新于 {{ dictionary?.lastRefreshedAt ? new Date(dictionary.lastRefreshedAt).toLocaleString() : '尚未生成' }}</span><button class="a-button" :disabled="busy || dictionaryUnavailable || dictionaryLoading" @click="refreshDictionary">刷新可选值</button></div>
    <div class="permission-data-body"><div class="permission-col admin-loading-region" :aria-busy="usersLoading"><div class="perm-col-title">用户 · {{ userTotal }}</div><div class="permission-user-list"><button v-for="user in users" :key="user.userId" class="permission-user-item" :class="{ active: selectedUserId === user.userId }" :disabled="usersLoading" @click="selectedUserId = user.userId"><strong>{{ user.displayName }} · {{ user.account }}</strong><small>{{ user.configuredDashboards ? `已配 ${user.configuredDashboards} 块看板` : '未配（全部可见）' }}</small></button></div><div class="admin-pagination"><button :disabled="usersLoading || userPage <= 1" @click="userPage--">上一页</button><span>{{ userPage }}</span><button :disabled="usersLoading || userPage * 50 >= userTotal" @click="userPage++">下一页</button></div><div v-if="usersLoading" class="admin-loading-mask" role="status"><span class="admin-loading-spinner" aria-hidden="true" />正在加载用户…</div></div>
      <div class="permission-col admin-loading-region" :aria-busy="boardsLoading"><div class="perm-col-title">可见看板 · {{ boardEntries.length }}</div><div class="permission-board-list"><button v-for="entry in boardEntries" :key="entry.key" class="permission-board-item" :class="{ active: selectedEntryKey === entry.key }" :disabled="boardsLoading" @click="selectedEntryKey = entry.key"><strong>{{ entry.name }} <span v-if="entry.split" class="a-tag">部分配置</span></strong><small>{{ entry.configured ? '已配置' : '全部（未设置数据权限）' }}</small></button></div><div v-if="boardsLoading" class="admin-loading-mask" role="status"><span class="admin-loading-spinner" aria-hidden="true" />正在加载看板…</div></div>
      <div class="permission-col permission-detail-col admin-loading-region" :aria-busy="dictionaryLoading"><template v-if="selectedBoard"><div class="data-perm-detail-header"><strong>{{ selectedEntry?.name }}</strong><span class="a-tag" :class="selectedEntry?.configured ? 'green' : 'gray'">{{ selectedEntry?.configured ? '已配置数据权限' : '全部（未设置数据权限）' }}</span><span v-if="hierarchyLoading" class="a-note">正在读取看板映射…</span><span v-else-if="hierarchyError" class="a-tag gray">{{ hierarchyError }}</span><span v-else-if="mappingUnavailable" class="a-tag">当前看板未配置数据范围映射</span><div class="permission-copy-row"><button class="a-button primary" :disabled="busy || dictionaryLoading || dictionaryUnavailable || hierarchyLoading || mappingUnavailable || !!hierarchyError || !hierarchy?.available || !dictionary" @click="saveScope">保存</button><button class="a-button" :disabled="busy || dictionaryLoading || dictionaryUnavailable || !dictionary" @click="clearScope">清除（回到全部可见）</button></div></div>
        <div class="permission-dimension-list"><div v-for="level in displayedLevels" :key="level.level" class="permission-dim"><strong>{{ levelLabel(level) }}</strong><input class="a-input" :value="levelSearch[level.level] ?? ''" :placeholder="`搜索${levelLabel(level)}…`" :aria-label="`搜索${levelLabel(level)}`" :disabled="dictionaryUnavailable || dictionaryLoading" @input="updateLevelSearch(level.level, ($event.target as HTMLInputElement).value)" /><div><label v-for="option in displayedOptions(level.level)" :key="option.label"><input type="checkbox" :checked="hasOption(level.level, option)" :indeterminate.prop="partiallySelected(level.level, option)" :disabled="dictionaryUnavailable || dictionaryLoading" @change="toggleOption(level.level, option, ($event.target as HTMLInputElement).checked)" />{{ option.label }}</label><label v-for="value in missingValues(level.level, optionsFor(level.level))" :key="value.code"><input type="checkbox" checked :disabled="dictionaryUnavailable || dictionaryLoading" @change="toggleOption(level.level, { label: value.label, values: [value.code] }, false)" />{{ value.label }}（已不在候选中）</label></div><div class="permission-dim-more"><span class="a-note">已显示 {{ displayedOptionCount(level.level) }} / {{ filteredOptionCount(level.level) }}</span><button v-if="remainingOptionCount(level.level) > 0" type="button" class="a-link" @click="loadMoreOptions(level.level)">加载更多（剩余 {{ remainingOptionCount(level.level) }}）</button><button v-if="hasLoadedMore(level.level)" type="button" class="a-link" @click="resetOptionPage(level.level)">收起</button></div></div>
        </div></template><div v-else-if="!boardsLoading && !usersLoading" class="a-empty">请先选择用户和看板</div><div v-if="dictionaryLoading" class="admin-loading-mask" role="status"><span class="admin-loading-spinner" aria-hidden="true" />正在加载维度选项…</div></div>
    </div>
  </div>
  <AdminConfirmDialog v-if="clearTarget" title="确认清除数据权限" :message="`确定清除「${clearTarget.userLabel}」在「${clearTarget.boardName}」的数据权限吗？`" description="清除后，该用户可查看此看板的全部数据。" confirm-text="确认清除" :pending="busy" danger @cancel="closeClearScope" @confirm="confirmClearScope" />
  </div>
</template>
<style scoped>
.admin-permissions-page { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
.admin-permissions-page > .a-tabs, .permission-filter { flex: none; }
.admin-permissions-page .admin-loading-region { min-height: 0; }
.permission-split { flex: 1; min-height: 0; grid-template-rows: minmax(0, 1fr); }
.permission-split .a-list-pane { display: flex; flex-direction: column; min-height: 0; padding-bottom: 0; overflow: hidden; }
.permission-split .role-search { flex: none; }
.permission-split .a-detail-pane { display: flex; flex-direction: column; min-height: 0; padding-bottom: 0; overflow: hidden; }
.permission-content { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
.permission-content > .a-toolbar { flex: none; }
.permission-role-list, .permission-content-scroll, .permission-user-list, .permission-board-list, .permission-dimension-list { flex: 1; min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; }
.permission-role-list, .permission-content-scroll { padding-bottom: 12px; }
.permission-section { margin: 12px 16px; border: 1px solid var(--a-border); border-radius: 6px; }
.permission-section header { display: flex; justify-content: space-between; padding: 12px; background: var(--a-surface2); }
.permission-check-grid { display: flex; flex-wrap: wrap; gap: 16px; padding: 14px; }
.matrix-row { display: grid; grid-template-columns: minmax(180px, 1fr) 72px 72px 96px; align-items: center; min-height: 38px; padding: 0 14px; border-top: 1px solid var(--a-border); }
.matrix-row > label, .matrix-row > span:not(:first-child) { text-align: center; }
.matrix-head { color: var(--a-faint); }
.permission-data-card { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
.permission-filter { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 14px; border: 1px solid var(--a-border); }
.permission-filter select { max-width: 100%; }
.permission-filter .a-note { margin-left: auto; }
.permission-data-body { display: grid; grid-template-columns: 270px 270px minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); flex: 1; min-height: 0; border: 1px solid var(--a-border); overflow: hidden; }
.permission-col { display: flex; flex-direction: column; min-width: 0; min-height: 0; border-right: 1px solid var(--a-border); overflow: hidden; }
.perm-col-title { flex: none; padding: 14px; border-bottom: 1px solid var(--a-border); }
.permission-user-item, .permission-board-item { display: block; width: 100%; padding: 12px 14px; text-align: left; border: 0; background: none; color: var(--a-text); overflow-wrap: anywhere; }
.permission-user-item.active, .permission-board-item.active { background: #24364b; }
.permission-user-item small, .permission-board-item small { display: block; color: var(--a-faint); }
.permission-detail-col { padding: 18px; border-right: 0; }
.data-perm-detail-header { display: flex; align-items: center; flex-wrap: wrap; flex: none; gap: 10px; padding-bottom: 14px; border-bottom: 1px solid var(--a-border); }
.data-perm-detail-header > strong { min-width: 0; overflow-wrap: anywhere; }
.data-perm-detail-header .a-tag { white-space: normal; }
.permission-dim { margin: 18px 0; }
.permission-dim > div { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 7px; }
.permission-copy-row { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 10px; margin-left: auto; }
.admin-pagination { display: flex; justify-content: flex-end; align-items: center; flex: none; gap: 10px; padding: 12px; }
.permission-role-list::-webkit-scrollbar, .permission-content-scroll::-webkit-scrollbar, .permission-user-list::-webkit-scrollbar, .permission-board-list::-webkit-scrollbar, .permission-dimension-list::-webkit-scrollbar { width: 8px; height: 8px; }
.permission-role-list::-webkit-scrollbar-thumb, .permission-content-scroll::-webkit-scrollbar-thumb, .permission-user-list::-webkit-scrollbar-thumb, .permission-board-list::-webkit-scrollbar-thumb, .permission-dimension-list::-webkit-scrollbar-thumb { border-radius: 4px; background: #53657d; }
@media (max-width: 1200px) {
  .permission-data-body { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 2fr); }
}
@media (max-width: 650px) {
  .admin-permissions-page .permission-split { display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 30%) minmax(0, 1fr); }
  .permission-data-body { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: minmax(0, 40%) minmax(0, 1fr); }
  .permission-detail-col { grid-column: 1 / -1; padding: 12px; border-top: 1px solid var(--a-border); }
  .perm-col-title { padding: 8px; }
  .admin-pagination { gap: 6px; padding: 8px; }
  .permission-split .a-list-pane { border-right: 0; border-bottom: 1px solid var(--a-border); }
}
</style>
