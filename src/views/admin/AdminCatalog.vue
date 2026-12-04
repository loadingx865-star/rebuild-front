<script setup lang="ts">
import AdminDialogCloseButton from './AdminDialogCloseButton.vue'
import { computed, onMounted, ref } from 'vue'
import { IconAlertTriangle, IconChevronDown, IconChevronRight, IconEdit, IconFolder, IconLayoutDashboard, IconPlus, IconShare, IconTrash, IconFolderSymlink } from '@tabler/icons-vue'
import { batchDirectoryAdminDashboards, createAdminDirectory, deleteAdminDirectory, getAdminDashboard, listAdminDashboards, listAdminDirectories, orderAdminDashboards, orderAdminDirectories, publishAdminDashboard, unpublishAdminDashboard, updateAdminDashboard, updateAdminDirectory, type AdminDashboard, type AdminDashboardDetail, type AdminDirectory } from '@/api/admin'
import { adminDashboardName, mergedPortalBoardPair, MERGED_PORTAL_BOARD_ANCHOR, MERGED_PORTAL_BOARD_CODES, MERGED_PORTAL_BOARD_NAME } from '@/config/adminDashboardCodes'
import { useMessage } from '@/composables/useMessage'
import AdminSearchInput from '@/components/common/AdminSearchInput.vue'

type Dialog = 'directory' | 'dashboard' | 'delete' | 'publish' | 'unpublish' | 'batch' | 'move' | null
const directories = ref<AdminDirectory[]>([])
const dashboards = ref<AdminDashboard[]>([])
const search = ref('')
const dialog = ref<Dialog>(null)
const activeDirectory = ref<AdminDirectory | null>(null)
// 弹窗当前作用的「渲染行」：普通行=1 个 code，合并行=贴片头+吸嘴两个 code。
const activeRow = ref<CatalogRow | null>(null)
const activeCodes = ref<string[]>([])
const activeLabel = ref('')
const publishDetail = ref<AdminDashboardDetail | null>(null)
const selectedCodes = ref<string[]>([])
const selectedDirectoryId = ref('')
const directoryDraft = ref({ name: '', description: '' })
const dashboardDraft = ref({ displayName: '', note: '' })
const busy = ref(false)
const loading = ref(false)
const { showMessage } = useMessage()
const expanded = ref<Record<string, boolean>>({})
/**
 * 目录页的**行级**视图：把「贴片头-吸嘴看板」的两个后端 code 渲染成 1 行（合并规则单一真源见 adminDashboardCodes.ts）。
 * 合并行落在锚点（吸嘴）所在的目录/位置，贴片头那一行不再单独出现；只剩一个 code 时按普通行展示。
 */
interface CatalogRow {
  key: string
  name: string
  codes: string[]
  boards: AdminDashboard[]
  anchor: AdminDashboard
  merged: boolean
  /** 上线开关显示态：合并行按**锚点**状态显示（两个都上线＝开、两个都草稿＝关、不一致时也按锚点）。 */
  published: boolean
  /** 两个 code 上线状态不一致 → 行名后加既有 a-tag「部分发布」。 */
  mixed: boolean
}
interface CatalogGroup { directory: AdminDirectory | null; key: string; rows: CatalogRow[] }

const displayName = (board: AdminDashboard) => board.displayName || adminDashboardName(board.dashboardCode)
const mergedRowTitle = `合并 ${MERGED_PORTAL_BOARD_CODES[0]} + ${MERGED_PORTAL_BOARD_CODES[1]}（数据来源 ${MERGED_PORTAL_BOARD_ANCHOR}）`
const rowDefaultName = (row: CatalogRow) => (row.merged ? MERGED_PORTAL_BOARD_NAME : adminDashboardName(row.anchor.dashboardCode))
const mergedPair = computed(() => mergedPortalBoardPair(dashboards.value))
function boardHitsSearch(board: AdminDashboard, extra = '') {
  const query = search.value.trim().toLowerCase()
  return !query || (board.dashboardCode + ' ' + displayName(board) + ' ' + (board.note ?? '') + ' ' + extra).toLowerCase().includes(query)
}
function singleRow(board: AdminDashboard): CatalogRow {
  return { key: board.dashboardCode, name: displayName(board), codes: [board.dashboardCode], boards: [board], anchor: board, merged: false, published: board.status === 'published', mixed: false }
}
function mergedRow(pair: { anchor: AdminDashboard; sibling: AdminDashboard }): CatalogRow {
  const boards = [pair.anchor, pair.sibling]
  return {
    key: MERGED_PORTAL_BOARD_NAME,
    // 名称默认值 = 门户入口名；用户在「修改」里自定义后按锚点上的名称显示。
    name: pair.anchor.displayName || MERGED_PORTAL_BOARD_NAME,
    codes: boards.map((board) => board.dashboardCode),
    boards,
    anchor: pair.anchor,
    merged: true,
    published: pair.anchor.status === 'published',
    mixed: pair.anchor.status !== pair.sibling.status,
  }
}
const catalogGroups = computed<CatalogGroup[]>(() => {
  const query = search.value.trim().toLowerCase()
  const pair = mergedPair.value
  const directoryNameHits = (directoryId: string | null) => !!query && directoryId !== null
    && (directories.value.find((directory) => directory.directoryId === directoryId)?.name.toLowerCase().includes(query) ?? false)
  // 合并行：两个 code 都在、且搜索命中任一 code/名称/备注（或命中任一所在目录名）时才渲染。
  const mergedVisible = !!pair && (!query
    || boardHitsSearch(pair.anchor, MERGED_PORTAL_BOARD_NAME)
    || boardHitsSearch(pair.sibling, MERGED_PORTAL_BOARD_NAME)
    || directoryNameHits(pair.anchor.directoryId)
    || directoryNameHits(pair.sibling.directoryId))
  const rowsOf = (directoryId: string | null): CatalogRow[] => {
    const boards = dashboards.value.filter((board) => (board.directoryId ?? null) === directoryId).sort((a, b) => a.sortNo - b.sortNo)
    // 目录名命中时展示该目录全部看板（沿用既有搜索行为）。
    const expanded = !query || directoryNameHits(directoryId)
    const rows: CatalogRow[] = []
    for (const board of boards) {
      if (pair && board.dashboardCode === pair.sibling.dashboardCode) continue
      if (pair && board.dashboardCode === pair.anchor.dashboardCode) {
        if (mergedVisible) rows.push(mergedRow(pair))
        continue
      }
      if (expanded || boardHitsSearch(board)) rows.push(singleRow(board))
    }
    return rows
  }
  const result: CatalogGroup[] = []
  for (const directory of directories.value) {
    const rows = rowsOf(directory.directoryId)
    if (!query || directoryNameHits(directory.directoryId) || rows.length) result.push({ directory, key: directory.directoryId, rows })
  }
  const unassigned = rowsOf(null)
  if (unassigned.length) result.push({ directory: null, key: '__unassigned__', rows: unassigned })
  return result
})
/** 工具条「N 张看板」与目录 count-badge 都按**渲染出来的行数**计算：合并行只算 1。 */
const renderedBoardCount = computed(() => catalogGroups.value.reduce((count, group) => count + group.rows.length, 0))
function showError(response: { message: string; traceId?: string }) {
  showMessage(response.message || '操作失败，请稍后重试', 'error')
  if (response.traceId) console.error('目录接口 traceId:', response.traceId)
}
async function loadAll() {
  loading.value = true
  try {
    const [dirs, boards] = await Promise.all([listAdminDirectories(), listAdminDashboards()])
    if (dirs.success && dirs.data) directories.value = dirs.data
    else showError(dirs)
    if (boards.success && boards.data) dashboards.value = boards.data
    else showError(boards)
    for (const dir of directories.value) if (!(dir.directoryId in expanded.value)) expanded.value[dir.directoryId] = true
  } finally { loading.value = false }
}
onMounted(() => { void loadAll() })
function openDirectory(dir: AdminDirectory | null) {
  activeDirectory.value = dir
  directoryDraft.value = { name: dir?.name ?? '', description: dir?.description ?? '' }
  dialog.value = 'directory'
}
async function saveDirectory() {
  if (busy.value) return
  if (!directoryDraft.value.name.trim()) { showMessage('请输入目录名称', 'warning'); return }
  busy.value = true
  try {
    const name = directoryDraft.value.name.trim()
    const description = directoryDraft.value.description.trim()
    const response = activeDirectory.value
      ? await updateAdminDirectory(activeDirectory.value.directoryId, { name, description: description || null })
      : await createAdminDirectory(description ? { name, description } : { name })
    if (!response.success) return showError(response)
    dialog.value = null
    showMessage('目录已保存', 'success')
    await loadAll()
  } finally { busy.value = false }
}
/** 弹窗当前作用的渲染行：合并行=两个 code 一起写，普通行=单 code。 */
function setActiveRow(row: CatalogRow) {
  activeRow.value = row
  activeCodes.value = [...row.codes]
  activeLabel.value = row.name
}
function openDashboard(row: CatalogRow) {
  setActiveRow(row)
  dashboardDraft.value = { displayName: row.name, note: row.anchor.note ?? '' }
  dialog.value = 'dashboard'
}
/** 合并行的「修改」把名称/备注**同时写两个 code**（名称默认值 = 门户入口名）。 */
async function saveDashboard() {
  if (busy.value) return
  const row = activeRow.value
  if (!row) return
  const name = dashboardDraft.value.displayName.trim()
  if (!name) { showMessage('请输入看板名称', 'warning'); return }
  busy.value = true
  try {
    const nextName = !row.boards.some((board) => board.displayName) && name === rowDefaultName(row) ? null : name
    const note = dashboardDraft.value.note.trim() || null
    for (const code of row.codes) {
      const response = await updateAdminDashboard(code, { displayName: nextName, note })
      if (!response.success) return showError(response)
    }
    dialog.value = null
    showMessage('看板已保存', 'success')
    await loadAll()
  } finally { busy.value = false }
}
function openDelete(dir: AdminDirectory) { activeDirectory.value = dir; dialog.value = 'delete' }
async function confirmDelete() {
  if (busy.value) return
  if (!activeDirectory.value) return
  busy.value = true
  try {
    const response = await deleteAdminDirectory(activeDirectory.value.directoryId)
    if (!response.success) return showError(response)
    dialog.value = null
    showMessage('目录已删除', 'success')
    await loadAll()
  } finally { busy.value = false }
}
/**
 * 上线开关：两个都上线 → 同时下线两个；否则同时上线两个（上线确认弹窗详情用锚点那条）。
 * 两个 code 状态不一致时开关按锚点显示，点击仍按「不是两个都上线就补齐上线」处理。
 */
async function toggleRowPublish(row: CatalogRow) {
  setActiveRow(row)
  if (row.boards.every((board) => board.status === 'published')) { dialog.value = 'unpublish'; return }
  const response = await getAdminDashboard(row.anchor.dashboardCode)
  if (!response.success || !response.data) return showError(response)
  publishDetail.value = response.data
  dialog.value = 'publish'
}
async function confirmUnpublish() {
  if (busy.value) return
  if (!activeCodes.value.length) return
  busy.value = true
  try {
    for (const code of activeCodes.value) {
      const response = await unpublishAdminDashboard(code)
      if (!response.success) return showError(response)
    }
    dialog.value = null
    showMessage('看板已下线', 'success')
    await loadAll()
  } finally { busy.value = false }
}
async function confirmPublish() {
  if (busy.value) return
  if (!activeCodes.value.length) return
  busy.value = true
  try {
    for (const code of activeCodes.value) {
      // 已上线的 code 跳过重复上线（避免后端把重复 publish 当成冲突），最终状态仍是「两个都上线」。
      if (activeRow.value?.boards.find((board) => board.dashboardCode === code)?.status === 'published') continue
      const response = await publishAdminDashboard(code)
      if (!response.success) return showError(response)
    }
    dialog.value = null
    showMessage('看板已上线', 'success')
    await loadAll()
  } finally { busy.value = false }
}
async function moveDirectory(direction: -1 | 1, dir: AdminDirectory) {
  if (search.value.trim()) return
  const index = directories.value.findIndex((item) => item.directoryId === dir.directoryId)
  const target = index + direction
  if (target < 0 || target >= directories.value.length) return
  const ordered = directories.value.map((item) => item.directoryId)
  ;[ordered[index], ordered[target]] = [ordered[target]!, ordered[index]!]
  const response = await orderAdminDirectories(ordered)
  if (!response.success) return showError(response)
  showMessage('排序已更新', 'success')
  await loadAll()
}
/** 排序按**渲染出来的行**算位置；合并行的两个 code 若同目录则展开后保持相邻（连续 sortNo）。 */
async function moveRow(direction: -1 | 1, row: CatalogRow, directoryId: string | null) {
  if (search.value.trim()) return
  const rows = catalogGroups.value.find((group) => (group.directory?.directoryId ?? null) === directoryId)?.rows ?? []
  const index = rows.findIndex((item) => item.key === row.key)
  const target = index + direction
  if (index < 0 || target < 0 || target >= rows.length) return
  const ordered = rows.map((item) => item.codes)
  ;[ordered[index], ordered[target]] = [ordered[target]!, ordered[index]!]
  const codes = ordered.flat()
  // 跨目录合并时本目录可能还有未出现在行里的 code：按原 sortNo 追加，避免打乱它们。
  const all = dashboards.value.filter((board) => (board.directoryId ?? null) === directoryId).sort((a, b) => a.sortNo - b.sortNo).map((board) => board.dashboardCode)
  for (const code of all) if (!codes.includes(code)) codes.push(code)
  const response = await orderAdminDashboards(directoryId, codes)
  if (!response.success) return showError(response)
  showMessage('排序已更新', 'success')
  await loadAll()
}
/** 合并行勾选 = 两个 code 一起选，批量归目录也一起走。 */
function toggleSelected(row: CatalogRow) {
  const all = row.codes.every((code) => selectedCodes.value.includes(code))
  selectedCodes.value = all
    ? selectedCodes.value.filter((code) => !row.codes.includes(code))
    : [...selectedCodes.value, ...row.codes.filter((code) => !selectedCodes.value.includes(code))]
}
const rowSelected = (row: CatalogRow) => row.codes.every((code) => selectedCodes.value.includes(code))
function openBatch() { selectedDirectoryId.value = directories.value[0]?.directoryId ?? ''; dialog.value = 'batch' }
function openMove(row: CatalogRow) { setActiveRow(row); selectedDirectoryId.value = row.anchor.directoryId ?? ''; dialog.value = 'move' }
/** 合并行的「移动」把两个 code 一起移到目标目录（「未归目录」= directoryId null）。 */
async function saveMove() {
  if (busy.value) return
  if (!activeCodes.value.length) return
  busy.value = true
  try {
    const directoryId = selectedDirectoryId.value || null
    for (const code of activeCodes.value) {
      const response = await updateAdminDashboard(code, { directoryId })
      if (!response.success) return showError(response)
    }
    dialog.value = null
    showMessage('看板已移动', 'success')
    await loadAll()
  } finally { busy.value = false }
}
/** 弹窗行的「当前位置」：两个 code 同目录时才有值；不一致时按无当前位置处理（不误禁用确认）。 */
const activeRowDirectoryId = computed(() => {
  const boards = activeRow.value?.boards ?? []
  if (!boards.length) return undefined
  const ids = boards.map((board) => board.directoryId ?? '')
  return ids.every((id) => id === ids[0]) ? ids[0] : undefined
})
const moveIsNoop = computed(() => activeRowDirectoryId.value !== undefined && activeRowDirectoryId.value === (selectedDirectoryId.value || ''))
async function saveBatch() {
  if (busy.value) return
  if (!selectedCodes.value.length || !selectedDirectoryId.value) { showMessage('请选择看板和目标目录', 'warning'); return }
  busy.value = true
  try {
    const response = await batchDirectoryAdminDashboards(selectedCodes.value, selectedDirectoryId.value)
    if (!response.success) return showError(response)
    selectedCodes.value = []
    dialog.value = null
    showMessage('看板归属已更新', 'success')
    await loadAll()
  } finally { busy.value = false }
}
</script>

<template>
  <div class="catalog-page">
    <div class="catalog-toolbar">
      <span><strong>{{ directories.length }}</strong> 个目录 · <strong>{{ renderedBoardCount }}</strong> 张看板</span>
      <div>
        <AdminSearchInput v-model="search" class="catalog-search" placeholder="搜索目录或看板…" aria-label="搜索目录或看板" show-search-icon />
        <button class="a-button" :disabled="!selectedCodes.length" @click="openBatch">批量归目录</button>
        <button class="a-button primary" @click="openDirectory(null)"><IconPlus :size="15" />新增目录</button>
      </div>
    </div>
    <div class="catalog-table-wrap admin-loading-region" :aria-busy="loading">
      <table>
        <thead><tr><th>名称</th><th>排序</th><th>备注</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>
          <template v-for="group in catalogGroups" :key="group.directory?.directoryId ?? 'unassigned'">
            <tr class="directory-row">
              <td><div class="tree-name">
                <button v-if="group.directory" class="tree-caret" :title="expanded[group.directory.directoryId] ? '收起' : '展开'" @click="expanded[group.directory.directoryId] = !expanded[group.directory.directoryId]">
                  <IconChevronDown v-if="expanded[group.directory.directoryId]" :size="15" /><IconChevronRight v-else :size="15" />
                </button><span v-else class="tree-spacer" />
                <IconFolder :size="18" class="folder" /><strong>{{ group.directory?.name ?? '未归目录' }}</strong>
                <span v-if="group.directory" class="count-badge">{{ group.rows.length }}</span>
              </div></td>
              <td><div v-if="group.directory" class="sort-control"><span>{{ group.directory.sortNo }}</span><div>
                <button title="上移" :disabled="!!search.trim() || directories[0]?.directoryId === group.directory.directoryId" @click="moveDirectory(-1, group.directory!)">▲</button>
                <button title="下移" :disabled="!!search.trim() || directories[directories.length - 1]?.directoryId === group.directory.directoryId" @click="moveDirectory(1, group.directory!)">▼</button>
              </div></div><span v-else>—</span></td>
              <td class="remark">{{ group.directory?.description || '—' }}</td>
              <td><span class="a-tag gray">{{ group.directory ? '目录' : '未归目录' }}</span></td>
                <td><div v-if="group.directory" class="a-action-row">
                <button class="a-link" @click="openDirectory(group.directory!)"><IconEdit :size="13" />修改</button>
                <button class="a-link" disabled title="目录移动接口未接入"><IconFolderSymlink :size="13" />移动</button>
                <button class="a-link danger" @click="openDelete(group.directory!)"><IconTrash :size="13" />删除</button>
              </div></td>
            </tr>
            <template v-if="!group.directory || search.trim() || expanded[group.directory.directoryId]">
              <tr v-for="row in group.rows" :key="row.key" class="board-row" :title="row.merged ? mergedRowTitle : undefined">
                <td><div class="tree-name board-indent">
                  <input type="checkbox" :checked="rowSelected(row)" :aria-label="'选择' + row.name" @change="toggleSelected(row)" />
                  <IconLayoutDashboard :size="16" class="board-icon" /><strong class="board">{{ row.name }}</strong>
                  <span v-if="row.mixed" class="a-tag">部分发布</span>
                  <span class="code-label">{{ row.anchor.dashboardCode }}</span>
                </div></td>
                <td><div class="sort-control"><span>{{ row.anchor.sortNo }}</span><div>
                  <button title="上移" :disabled="!!search.trim() || group.rows[0]?.key === row.key" @click="moveRow(-1, row, group.directory?.directoryId ?? null)">▲</button>
                  <button title="下移" :disabled="!!search.trim() || group.rows[group.rows.length - 1]?.key === row.key" @click="moveRow(1, row, group.directory?.directoryId ?? null)">▼</button>
                </div></div></td>
                <td class="remark">{{ row.anchor.note || '—' }}</td>
                <td><button class="a-switch" :class="{ on: row.published }" role="switch" :aria-checked="row.published" :aria-label="`${row.name}：${row.published ? '下线' : '上线'}`" @click="toggleRowPublish(row)" /></td>
                <td><div class="a-action-row">
                  <button class="a-link" disabled title="看板分享服务未接入"><IconShare :size="13" />分享</button>
                  <button class="a-link" @click="openDashboard(row)"><IconEdit :size="13" />修改</button>
                  <button class="a-link" @click="openMove(row)"><IconFolderSymlink :size="13" />移动</button>
                </div></td>
              </tr>
            </template>
          </template>
          <tr v-if="!loading && !catalogGroups.length"><td colspan="5" class="a-empty">没有匹配的目录或看板</td></tr>
        </tbody>
      </table>
      <div v-if="loading" class="admin-loading-mask" role="status"><span class="admin-loading-spinner" aria-hidden="true" />正在加载目录与看板…</div>
    </div>
    <Transition name="app-dialog" appear>
    <div v-if="dialog" class="a-modal-backdrop" @click.self="!busy && (dialog = null)">
      <div class="a-modal catalog-modal" :class="{ 'catalog-modal-compact': dialog === 'move', 'catalog-modal-confirm': dialog === 'delete' || dialog === 'publish' || dialog === 'unpublish' }" role="dialog" aria-modal="true">
        <header><h2>{{ dialog === 'directory' ? (activeDirectory ? '编辑目录' : '新增目录') : dialog === 'dashboard' ? '编辑看板' : dialog === 'publish' ? '确认上线' : dialog === 'unpublish' ? '确认下线' : dialog === 'batch' ? '批量归目录' : dialog === 'move' ? `移动「${activeLabel}」` : '确认删除' }}</h2><AdminDialogCloseButton :disabled="busy" @click="dialog = null" /></header>
        <div v-if="dialog === 'directory'" class="modal-body">
          <label>目录名称 <span class="required">*</span><input v-model="directoryDraft.name" class="a-input" placeholder="请输入目录名称" /></label>
          <label v-if="!activeDirectory">上级目录<select disabled><option>顶层目录</option></select><small class="a-note">多级目录尚未接入</small></label>
          <label>状态<select disabled><option>尚未接入</option></select></label>
          <label>备注<input v-model="directoryDraft.description" class="a-input" placeholder="选填，用于说明该目录" /></label>
        </div>
        <div v-else-if="dialog === 'dashboard'" class="modal-body">
          <label>看板名称 <span class="required">*</span><input v-model="dashboardDraft.displayName" class="a-input" placeholder="请输入看板名称" /></label>
          <label>状态<select disabled><option>{{ activeRow?.published ? '已上线' : '未上线' }}</option></select><small class="a-note">在列表状态栏调整，上线前需确认数据权限</small></label>
          <label>备注<input v-model="dashboardDraft.note" class="a-input" placeholder="选填，用于说明该看板" /></label>
        </div>
        <div v-else-if="dialog === 'batch'" class="modal-body">
          <p>已选择 {{ selectedCodes.length }} 张看板。只修改归属，不改变上线状态。</p>
          <label>目标目录<select v-model="selectedDirectoryId"><option v-for="directory in directories" :key="directory.directoryId" :value="directory.directoryId">{{ directory.name }}</option></select></label>
        </div>
        <div v-else-if="dialog === 'move'" class="modal-body">
          <p class="move-intro">选择要移动到的目标目录：</p>
          <div class="move-target-list">
            <label v-for="target in [{ directoryId: '', name: '未归目录', dashboardCount: 0 }, ...directories]" :key="target.directoryId || 'root'" class="move-target-item" :class="{ 'is-current': activeRowDirectoryId !== undefined && target.directoryId === activeRowDirectoryId }"><input v-model="selectedDirectoryId" type="radio" :value="target.directoryId" /><span class="move-target-name">{{ target.name }}</span><small class="move-target-meta">{{ activeRowDirectoryId !== undefined && target.directoryId === activeRowDirectoryId ? '当前位置' : target.directoryId ? `${target.dashboardCount} 块看板` : '' }}</small></label>
          </div>
        </div>
        <div v-else-if="dialog === 'publish'" class="modal-body">
          <p>该看板当前有 {{ publishDetail?.visibleUserCount ?? 0 }} 个可见用户，其中 {{ publishDetail?.unconfiguredDataPermissionCount ?? 0 }} 个用户未配置数据权限。</p>
          <p class="publish-warning">上线后，未配置数据权限的用户将看到全部数据。确认继续？</p>
        </div>
        <div v-else-if="dialog === 'unpublish'" class="modal-body confirm-body"><IconAlertTriangle :size="40" /><strong>确定下线「{{ activeLabel }}」吗？</strong><small class="a-note">下线后看板将从门户和侧边栏消失，权限与数据权限保留。</small></div>
        <div v-else class="modal-body confirm-body"><IconAlertTriangle :size="40" /><strong>确定要删除目录「{{ activeDirectory?.name }}」吗？</strong><small class="a-note">目录必须为空；删除后不可恢复。</small></div>
        <footer>
          <button class="a-button" :disabled="busy" @click="dialog = null">取消</button>
          <button v-if="dialog === 'directory'" class="a-button primary" :aria-busy="busy" :disabled="busy" @click="saveDirectory">保存</button>
          <button v-else-if="dialog === 'dashboard'" class="a-button primary" :aria-busy="busy" :disabled="busy" @click="saveDashboard">保存</button>
          <button v-else-if="dialog === 'batch'" class="a-button primary" :aria-busy="busy" :disabled="busy" @click="saveBatch">确认归目录</button>
          <button v-else-if="dialog === 'move'" class="a-button primary" :aria-busy="busy" :disabled="busy || moveIsNoop" @click="saveMove">确认移动</button>
          <button v-else-if="dialog === 'publish'" class="a-button primary" :aria-busy="busy" :disabled="busy" @click="confirmPublish">确认上线</button>
          <button v-else-if="dialog === 'unpublish'" class="a-button primary" :aria-busy="busy" :disabled="busy" @click="confirmUnpublish">确认下线</button>
          <button v-else class="a-button primary delete-confirm" :aria-busy="busy" :disabled="busy" @click="confirmDelete">确认删除</button>
        </footer>
      </div>
    </div>
    </Transition>
  </div>
</template>

<style scoped>
.catalog-page{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0;overflow:hidden}
.catalog-toolbar{display:flex;flex:none;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px;border:1px solid var(--a-border);border-radius:8px 8px 0 0;background:var(--a-surface);color:var(--a-muted)}
.catalog-toolbar>div,.catalog-search,.tree-name,.sort-control{display:flex;align-items:center;gap:8px}
.catalog-toolbar strong{color:var(--a-text)}
.catalog-search{--admin-search-width:220px;height:35px;padding:0 10px;border:1px solid #344154;border-radius:5px;background:var(--a-surface2)}
.catalog-table-wrap{flex:1 1 auto;min-height:0;overflow:auto;border:1px solid var(--a-border);border-top:0;border-radius:0 0 8px 8px;background:var(--a-surface);overscroll-behavior:contain}
.catalog-table-wrap table{min-width:1080px}
.catalog-table-wrap th{position:sticky;top:0;z-index:2}
.catalog-table-wrap th:first-child{width:34%}
.catalog-table-wrap th:nth-child(2){width:10%}
.catalog-table-wrap th:nth-child(3){width:26%}
.catalog-table-wrap th:nth-child(4){width:10%}
.directory-row td{background:var(--a-surface2);font-weight:600}
.tree-name{min-width:0}
.tree-name strong{overflow:hidden;text-overflow:ellipsis}
.tree-name .board{color:var(--a-muted);font-weight:400}
.board-indent{padding-left:34px}
.code-label{margin-left:8px;color:var(--a-faint);font-size:11px}
.tree-caret,.tree-spacer{display:grid;place-items:center;flex:none;width:20px;height:22px;padding:0;border:0;background:none;color:var(--a-faint)}
.folder{flex:none;color:#6fc5e9}
.board-icon{flex:none;color:var(--a-faint)}
.count-badge{padding:1px 7px;border-radius:9px;background:#244164;color:#8dbdff;font-size:11px}
.remark{color:var(--a-muted)}
.sort-control{color:var(--a-faint)}
.sort-control>div{display:grid}
.sort-control button{padding:0;border:0;background:none;color:var(--a-faint);font-size:9px;line-height:10px}
.required{color:#fb777c}
.modal-body textarea{min-height:70px;padding:8px 10px;resize:vertical}
.publish-warning{padding:10px 12px;border:1px solid #55452f;border-radius:5px;background:#322719;color:#f4b55b}
.confirm-body{justify-items:center;text-align:center}
.confirm-body svg{color:#fb777c}
.catalog-page .a-action-row{gap:4px;flex-wrap:nowrap}
.catalog-page .a-action-row .a-link{padding:2px 6px;border-radius:4px}
.catalog-table-wrap th:last-child,.catalog-table-wrap td:last-child{min-width:230px}
.catalog-page .a-action-row .a-link:hover{background:rgba(59,130,246,.15)}
.catalog-page .a-action-row .a-link.danger:hover{background:rgba(248,113,113,.14)}
.catalog-page .a-action-row .a-link:disabled{color:var(--a-faint);opacity:.5}
.catalog-page .a-modal-backdrop{background:rgba(5,8,14,.72)}
.catalog-page .catalog-modal{width:520px;max-width:90vw;max-height:85vh;border-radius:12px;background:var(--a-surface);box-shadow:0 20px 60px rgba(0,0,0,.55)}
.catalog-page .catalog-modal-compact{width:460px}
.catalog-page .catalog-modal-confirm{width:400px}
.catalog-page .catalog-modal header{padding:18px 24px}
.catalog-page .catalog-modal .modal-body{padding:24px;gap:18px}
.catalog-modal .modal-body > label{display:block;color:var(--a-text);font-weight:500}
.catalog-modal .modal-body > label .a-input,.catalog-modal .modal-body > label select{display:block;width:100%;margin-top:6px;font-weight:400}
.catalog-modal .modal-body > label .a-note{display:block;margin-top:6px}
.catalog-modal .modal-body .a-note{color:var(--a-faint);font-size:12px;font-weight:400}
.catalog-page .catalog-modal footer{padding:16px 24px;gap:10px}
.catalog-page .catalog-modal .a-button{padding:7px 16px;border-radius:6px;font-weight:500}
.move-intro{margin:0;color:var(--a-muted);font-size:12px}
.move-target-list{max-height:350px;overflow-y:auto}
.catalog-modal .move-target-item{display:flex;align-items:center;gap:10px;padding:10px 12px;margin-bottom:8px;border:1px solid var(--a-border);border-radius:8px;background:var(--a-surface2);cursor:pointer}
.catalog-modal .move-target-item:last-child{margin-bottom:0}
.catalog-modal .move-target-item:hover{border-color:var(--a-blue);background:#23364d}
.catalog-modal .move-target-item.is-current{opacity:.6}
.catalog-modal .move-target-item input{flex:none;width:15px;height:15px}
.catalog-modal .move-target-name{flex:1}
.catalog-modal .move-target-meta{color:var(--a-faint);font-size:12px;font-weight:400}
.catalog-modal .confirm-body{justify-items:center;gap:8px;text-align:center}
.catalog-modal .confirm-body strong{font-size:14px}
.admin-app .catalog-modal .a-button.delete-confirm{background:#f87171;border-color:#f87171;color:#fff}
.a-button:disabled{opacity:.5;cursor:not-allowed}
@media(max-width:700px){.catalog-toolbar{align-items:stretch;flex-direction:column}.catalog-toolbar>div{width:100%;flex-wrap:wrap}.catalog-search{--admin-search-width:auto;flex:1}}
@media(max-width:900px){.catalog-table-wrap th:first-child,.catalog-table-wrap td:first-child{position:sticky;left:0;z-index:1;background:var(--a-surface);box-shadow:1px 0 0 var(--a-border)}.catalog-table-wrap th:first-child{z-index:3}.catalog-table-wrap th:first-child,.catalog-table-wrap .directory-row td:first-child{background:var(--a-surface2)}.catalog-table-wrap tbody tr:hover td:first-child{background:#1c2634}}
</style>
