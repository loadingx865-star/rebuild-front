<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { IconArrowRight, IconChartBar, IconChevronRight, IconFolder, IconLayoutDashboard, IconSearch, IconTarget, IconTool, IconUsers } from '@tabler/icons-vue'
import { portalEntries } from '@/config/portalEntries'
import { backendCodes } from '@/config/adminDashboardCodes'
import { listPortalDirectories, listPortalDashboards, type PortalDirectory, type PortalDashboard } from '@/api/dashboardCatalog'
import AppHeader from '@/components/common/AppHeader.vue'
import SectionNavigation from '@/components/common/SectionNavigation.vue'

const router = useRouter()
const route = useRoute()
const PortalModal = defineAsyncComponent(() => import('@/views/Portal.vue'))
const search = ref('')
const activeCategory = ref('all')
const directories = ref<PortalDirectory[]>([])
const dashboards = ref<PortalDashboard[]>([])
const loading = ref(false)
const error = ref('')
const colors = ['#7dd3fc', '#fcd34d', '#6ee7b7', '#c4b5fd']
const entries = computed(() => dashboards.value.flatMap((board) => {
  if (!directories.value.some((directory) => directory.directoryId === board.directoryId)) return []
  // 一个已授权、已上线的后端模块可对应多个前端看板（通用/HMI 中控）。
  const locals = portalEntries.filter((entry) => backendCodes[entry.code] === board.dashboardCode)
  return locals.map((local, index) => ({
    ...local,
    name: index === 0 ? board.displayName ?? local.name : local.name,
    directoryId: board.directoryId,
    sortNo: board.sortNo,
  }))
}).sort((a, b) => a.sortNo - b.sortNo))
const expandedCategories = ref<string[]>([])
const directoryGroups = computed(() => [...directories.value].sort((a, b) => a.sortNo - b.sortNo).map((directory, index) => ({
  id: directory.directoryId, name: directory.name, color: colors[index % colors.length]!,
  entries: entries.value.filter((entry) => entry.directoryId === directory.directoryId),
})).filter((group) => group.entries.length))
const icons = { line: IconChartBar, quality: IconTarget, control: IconLayoutDashboard, equipment: IconTool, personnel: IconUsers }
const visibleEntries = computed(() => directoryGroups.value.flatMap((group) => group.entries).filter((entry) => {
  const query = search.value.trim().toLowerCase()
  const category = entry.directoryId
  return (!query || entry.name.toLowerCase().includes(query) || entry.description.toLowerCase().includes(query))
    && (activeCategory.value === 'all' || category === activeCategory.value || entry.code === activeCategory.value)
}))
function toggleCategory(id: string): void {
  expandedCategories.value = expandedCategories.value.includes(id)
    ? expandedCategories.value.filter((item) => item !== id)
    : [...expandedCategories.value, id]
}
function selectCategory(id: string): void {
  activeCategory.value = id
  if (id !== 'all' && !expandedCategories.value.includes(id)) expandedCategories.value.push(id)
}
function categoryFor(entry: (typeof entries.value)[number]) {
  return directoryGroups.value.find((category) => category.id === entry.directoryId)!
}
function openEntry(code: string): void {
  const entry = entries.value.find((item) => item.code === code)
  if (!entry) return
  void router.push({ path: '/dashboards', query: { editDashboard: code } })
}
async function loadCatalog() {
  loading.value = true; error.value = ''
  try {
    const [dirs, boards] = await Promise.all([listPortalDirectories(), listPortalDashboards()])
    if (!dirs.success || !dirs.data) { error.value = dirs.message; return }
    if (!boards.success || !boards.data) { error.value = boards.message; return }
    directories.value = dirs.data; dashboards.value = boards.data
    expandedCategories.value = dirs.data.map((directory) => directory.directoryId)
    if (activeCategory.value !== 'all' && !directoryGroups.value.some((group) => group.id === activeCategory.value || group.entries.some((entry) => entry.code === activeCategory.value))) activeCategory.value = 'all'
  } finally { loading.value = false }
}
onMounted(() => { void loadCatalog() })
</script>

<template>
  <main class="catalog-page">
    <AppHeader />
    <div class="catalog-shell">
      <aside class="catalog-primary-nav"><SectionNavigation active="catalog" /></aside>
      <div class="catalog-main">
      <!-- <h1 class="welcome-title">欢迎使用制造运营看板</h1> -->
      <div class="catalog-body">
        <nav class="catalog-directory" aria-label="看板目录">
          <button
            type="button" class="directory-item" :class="{ active: activeCategory === 'all' }"
            @click="selectCategory('all')">
            <IconLayoutDashboard :size="16" /><span class="directory-name">全部</span><span class="directory-count">{{
              entries.length }}</span>
          </button>
          <div v-for="group in directoryGroups" :key="group.id">
            <div class="directory-parent" :class="{ active: activeCategory === group.id }">
              <button
                type="button" class="directory-caret"
                :aria-label="`${expandedCategories.includes(group.id) ? '折叠' : '展开'}${group.name}`"
                :aria-expanded="expandedCategories.includes(group.id)" @click="toggleCategory(group.id)">
                <IconChevronRight :size="14" :class="{ expanded: expandedCategories.includes(group.id) }" />
              </button>
              <button type="button" class="directory-item" @click="selectCategory(group.id)">
                <IconFolder :size="16" /><span class="directory-name">{{ group.name }}</span><span
                  class="directory-count">{{ group.entries.length }}</span>
              </button>
            </div>
            <div v-if="expandedCategories.includes(group.id)" class="directory-children">
              <button
                v-for="entry in group.entries" :key="entry.code" type="button" class="directory-item child"
                :class="{ active: activeCategory === entry.code }" :title="entry.name"
                @click="activeCategory = entry.code">
                <IconLayoutDashboard :size="14" /><span class="directory-name">{{ entry.name }}</span>
              </button>
            </div>
          </div>
        </nav>
        <div class="catalog-results">
          <p v-if="error" role="alert">{{ error }} <button type="button" @click="loadCatalog">重试</button></p>
          <div class="results-toolbar"><label class="catalog-search">
              <IconSearch :size="15" /><input v-model="search" type="search" placeholder="搜索看板..." aria-label="搜索看板" />
            </label>
            <div class="result-count">共 <strong>{{ visibleEntries.length }}</strong> 块看板</div>
          </div>
          <section class="catalog-grid" :class="{ 'is-loading': loading }" aria-label="看板列表" :aria-busy="loading">
            <template v-if="loading">
              <div v-for="index in 6" :key="`catalog-skeleton-${index}`" class="catalog-card catalog-card--skeleton" aria-hidden="true">
                <span class="skeleton-card-top"><span class="skeleton-block skeleton-icon" /><span class="skeleton-title-area"><span class="skeleton-block skeleton-title" /><span class="skeleton-block skeleton-category" /></span></span>
                <span class="skeleton-block skeleton-description" /><span class="skeleton-block skeleton-description skeleton-description--short" />
                <span class="skeleton-footer"><span class="skeleton-block skeleton-footer-text" /><span class="skeleton-block skeleton-footer-icon" /></span>
              </div>
              <div class="catalog-loading" role="status" aria-live="polite"><span class="catalog-loading-spinner" aria-hidden="true" /><span>正在加载看板…</span></div>
            </template>
            <template v-else>
              <button
                v-for="entry in visibleEntries" :key="entry.code" type="button" class="catalog-card"
                :style="{ '--card-accent': categoryFor(entry).color }" @click="openEntry(entry.code)">
                <span class="card-top"><span class="card-icon">
                    <component :is="icons[entry.icon]" :size="19" />
                  </span><span class="card-title-area"><span class="card-title">{{ entry.name }}</span><span
                      class="card-category">{{ categoryFor(entry).name }}</span></span></span>
                <span class="card-description">{{ entry.description }}</span>
                <span class="card-footer"><span class="card-entry-text">进入看板</span>
                  <IconArrowRight class="enter-icon" :size="16" />
                </span>
              </button>
            </template>
          </section>
          <p v-if="!loading && !error && visibleEntries.length === 0" class="catalog-empty">{{ entries.length ? '没有匹配的看板' : '暂无可访问的看板' }}</p>
        </div>
      </div>
      </div>
    </div>
    <PortalModal v-if="typeof route.query.editDashboard === 'string'" modal-only />
  </main>
</template>

<style scoped>
.catalog-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  color: #edf2f7;
  background: #0b0f17;
  box-sizing: border-box;
}

.catalog-topbar {
  position: relative;
  z-index: 20;
  height: 56px;
  flex: 0 0 56px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 24px;
  border-bottom: 1px solid rgba(255, 255, 255, .07);
  background: #0b0f17;
}

.catalog-brand,
.catalog-account,
.top-icon,
.role-preview {
  display: flex;
  align-items: center;
}

.catalog-brand {
  gap: 12px;
  color: #edf2f7;
  font-size: 13px;
  font-weight: 600;
}

.catalog-brand img {
  width: 112px;
  height: 25px;
  object-fit: contain;
}

.brand-divider {
  width: 1px;
  height: 19px;
  background: rgba(255, 255, 255, .2);
}

.catalog-account {
  gap: 8px;
  color: #e8eef6;
}

.role-preview {
  gap: 7px;
  color: #64748b;
  font-size: 11px;
}

.role-preview select {
  height: 30px;
  padding: 0 9px;
  color: #edf2f7;
  border: 1px solid rgba(255, 255, 255, .14);
  border-radius: 6px;
  background: #1a2332;
  outline: 0;
  font: 12px inherit;
}

.role-preview select:focus {
  border-color: #3b82f6;
  box-shadow: 0 0 0 3px rgba(59, 130, 246, .18);
}

.top-icon {
  justify-content: center;
  width: 32px;
  height: 32px;
  margin-right: 8px;
  color: #94a3b8;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
}

.top-icon:hover {
  color: #edf2f7;
  background: #131a26;
  border-color: rgba(255, 255, 255, .1);
}

.account-avatar {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  color: #fff;
  border-radius: 50%;
  background: linear-gradient(135deg, #3b82f6, #8b5cf6);
  font-size: 11px;
}

.account-name {
  font-size: 12px;
  font-weight: 500;
}

.account-role {
  color: #64748b;
  font-size: 11px;
}

.user-menu-wrap {
  position: relative;
}

.user-trigger {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  padding: 4px 10px 4px 4px;
  color: #edf2f7;
  border: 1px solid rgba(255, 255, 255, .1);
  border-radius: 20px;
  background: #131a26;
  cursor: pointer;
  transition: background .15s ease, border-color .15s ease;
}

.user-trigger:hover,
.user-menu-wrap.open .user-trigger {
  background: #1a2332;
  border-color: rgba(255, 255, 255, .18);
}

.user-chevron {
  color: #64748b;
  transition: transform .2s ease;
}

.user-menu-wrap:hover .user-chevron,
.user-menu-wrap.open .user-chevron {
  transform: rotate(180deg);
}

.user-dropdown {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 200;
  min-width: 220px;
  padding: 6px;
  border: 1px solid rgba(255, 255, 255, .14);
  border-radius: 10px;
  background: #131a26;
  box-shadow: 0 12px 32px rgba(0, 0, 0, .5);
  opacity: 0;
  visibility: hidden;
  transform: translateY(-6px);
  transition: opacity .18s ease, visibility .18s ease, transform .18s ease;
}

.user-menu-wrap:hover .user-dropdown,
.user-menu-wrap.open .user-dropdown {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
}

.user-dropdown::before {
  position: absolute;
  top: -10px;
  right: 0;
  left: 0;
  height: 10px;
  content: '';
}

.dropdown-header {
  padding: 10px 12px;
  margin-bottom: 6px;
  border-bottom: 1px solid rgba(255, 255, 255, .06);
}

.dropdown-header .d-name {
  color: #edf2f7;
  font-size: 13px;
  font-weight: 600;
}

.dropdown-header .d-role {
  margin-top: 3px;
  color: #64748b;
  font-size: 11.5px;
}

.dropdown-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 12px;
  color: #94a3b8;
  border: 0;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  font-size: 13px;
  text-align: left;
  transition: color .15s ease, background .15s ease;
}

.dropdown-item:hover {
  color: #edf2f7;
  background: #1a2332;
}

.dropdown-item.danger {
  color: #f87171;
}

.dropdown-item.danger:hover {
  color: #fca5a5;
  background: rgba(239, 68, 68, .08);
}

.dropdown-divider {
  height: 1px;
  margin: 6px 0;
  background: rgba(255, 255, 255, .06);
}

.catalog-main {
  min-width: 0;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  margin: 0;
  padding: clamp(24px, 2.2vw, 56px) clamp(16px, 2.2vw, 64px);
}

.catalog-shell{display:flex;flex:1 1 auto;min-height:0;overflow:hidden}
.catalog-primary-nav{flex:none;width:76px;padding:16px 0;background:#0d141e;font-size:13px}

.welcome-title {
  margin: 0 0 20px;
  color: #edf2f7;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -.2px;
}

.catalog-body {
  min-height: 0;
  flex: 1 1 auto;
  display: flex;
  align-items: stretch;
  gap: clamp(24px, 1.8vw, 40px);
  overflow: hidden;
}

.catalog-directory {
  width: clamp(220px, 13vw, 360px);
  height: 100%;
  max-height: none;
  flex: 0 0 clamp(220px, 13vw, 360px);
  overflow-y: auto;
  overscroll-behavior-y: contain;
  padding: 8px;
  border: 1px solid rgba(255, 255, 255, .06);
  border-radius: 10px;
  background: #131a26;
}

.directory-parent {
  position: relative;
  display: flex;
  align-items: center;
  border-radius: 6px;
}

.directory-parent.active {
  background: #1a2332;
}

.directory-parent.active::before {
  position: absolute;
  left: 0;
  width: 3px;
  height: 16px;
  border-radius: 0 2px 2px 0;
  background: #3b82f6;
  content: '';
}

.directory-parent.active .directory-item {
  color: #edf2f7;
  font-weight: 500;
}

.directory-parent.active .directory-item svg {
  color: #3b82f6;
}

.directory-parent.active .directory-count {
  color: #94a3b8;
}

.directory-item {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  min-width: 0;
  gap: 8px;
  padding: 8px 10px;
  color: #94a3b8;
  border: 0;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  font-size: 14px;
  text-align: left;
}

.directory-item:hover {
  color: #edf2f7;
  background: #1a2332;
}

.directory-item.active {
  color: #edf2f7;
  background: #1a2332;
  font-weight: 500;
}

.directory-item.active::before {
  position: absolute;
  left: 0;
  width: 3px;
  height: 16px;
  border-radius: 0 2px 2px 0;
  background: #3b82f6;
  content: '';
}

.directory-item svg {
  flex: none;
  color: #64748b;
}

.directory-item.active>svg {
  color: #3b82f6;
}

.directory-caret {
  display: grid;
  place-items: center;
  width: 18px;
  height: 28px;
  flex: 0 0 18px;
  padding: 0;
  color: #64748b;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.directory-caret svg {
  transition: transform .15s;
}

.directory-caret svg.expanded {
  transform: rotate(90deg);
}

.directory-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.directory-count {
  margin-left: auto;
  color: #64748b;
  font-family: 'SF Mono', monospace;
  font-size: 11px;
}

.directory-children {
  margin: 0 0 4px 20px;
  padding-left: 6px;
  border-left: 1px solid rgba(255, 255, 255, .06);
}

.directory-item.child {
  padding: 7px 8px;
  font-size: 14px;
}

.catalog-results {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.results-toolbar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}

.catalog-search {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 260px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid rgba(255, 255, 255, .14);
  border-radius: 6px;
  background: #1a2332;
  color: #94a3b8;
}

.catalog-search:focus-within {
  border-color: #3b82f6;
  box-shadow: 0 0 0 3px rgba(59, 130, 246, .18);
}

.catalog-search input {
  width: 100%;
  border: 0;
  outline: 0;
  color: #edf2f7;
  background: transparent;
  font: inherit;
  font-size: 13px;
}

.catalog-search input::placeholder {
  color: #94a3b8;
}

.result-count {
  color: #64748b;
  font-size: 12px;
}

.result-count strong {
  margin: 0 2px;
  color: #3b82f6;
  font-family: 'SF Mono', monospace;
  font-size: 14px;
}

.catalog-tabs {
  display: none;
}

.catalog-grid {
  min-height: 0;
  flex: 1 1 auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 16px;
  align-content: start;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior-y: contain;
  padding: 0 4px 4px 0;
}

.catalog-card {
  height: 172px;
  padding: 18px;
  display: flex;
  flex-direction: column;
  border: 1px solid rgba(255, 255, 255, .06);
  border-radius: 10px;
  color: inherit;
  background: #131a26;
  text-align: left;
  cursor: pointer;
  transition: border-color .18s, background .18s;
}

.catalog-grid.is-loading {
  position: relative;
  min-height: 360px;
  overflow: hidden;
}

.catalog-card--skeleton {
  cursor: default;
  pointer-events: none;
}

.skeleton-card-top,
.skeleton-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.skeleton-card-top {
  margin-bottom: 20px;
}

.skeleton-title-area {
  flex: 1;
  min-width: 0;
  margin-left: 11px;
}

.skeleton-block {
  display: block;
  border-radius: 4px;
  background: linear-gradient(90deg, #1c2737 25%, #2b3e55 50%, #1c2737 75%);
  background-size: 200% 100%;
  animation: catalog-skeleton-shimmer 1.6s ease-in-out infinite;
}

.skeleton-icon {
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: 8px;
}

.skeleton-title {
  width: 72%;
  height: 14px;
  margin-bottom: 8px;
}

.skeleton-category {
  width: 38%;
  height: 10px;
}

.skeleton-description {
  width: 100%;
  height: 10px;
  margin-bottom: 8px;
}

.skeleton-description--short {
  width: 65%;
}

.skeleton-footer {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid rgba(255, 255, 255, .06);
}

.skeleton-footer-text {
  width: 56px;
  height: 10px;
}

.skeleton-footer-icon {
  width: 16px;
  height: 10px;
}

.catalog-loading {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: #cbd5e1;
  background: rgba(11, 15, 23, .55);
  font-size: 13px;
}

.catalog-loading-spinner {
  width: 32px;
  height: 32px;
  margin-bottom: 14px;
  border: 3px solid rgba(125, 211, 252, .18);
  border-top-color: #7dd3fc;
  border-radius: 50%;
  animation: catalog-loading-spin .8s linear infinite;
}

@keyframes catalog-loading-spin {
  to { transform: rotate(360deg); }
}

@keyframes catalog-skeleton-shimmer {
  from { background-position: 200% 0; }
  to { background-position: -200% 0; }
}

@media (prefers-reduced-motion: reduce) {
  .skeleton-block,
  .catalog-loading-spinner {
    animation: none;
  }
}

.catalog-card:hover,
.catalog-card:focus-visible {
  border-color: rgba(255, 255, 255, .14);
  background: #1a2332;
  outline: none;
}

.card-top,
.card-footer {
  display: flex;
  align-items: center;
  gap: 11px;
}

.card-top {
  align-items: flex-start;
  margin-bottom: 14px;
}

.card-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: 8px;
  color: var(--card-accent, #7dd3fc);
  background: rgba(255, 255, 255, .04);
}

.card-title-area {
  flex: 1;
  min-width: 0;
}

.card-title {
  display: block;
  overflow: hidden;
  color: #edf2f7;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-category {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 3px;
  color: #64748b;
  font-size: 12px;
}

.card-category::before {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--card-accent, #64748b);
  content: '';
}

.enter-icon {
  color: #64748b;
  transition: transform .18s, color .18s;
}

.catalog-card:hover .enter-icon {
  color: #3b82f6;
  transform: translateX(3px);
}

.card-description {
  display: -webkit-box;
  flex: 1;
  min-height: 38px;
  overflow: hidden;
  color: #94a3b8;
  font-size: 12.5px;
  line-height: 1.55;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.card-footer {
  justify-content: space-between;
  padding-top: 12px;
  color: #64748b;
  border-top: 1px solid rgba(255, 255, 255, .06);
  font-size: 12px;
}

.card-entry-text {
  color: #64748b;
  transition: color .18s;
}

.catalog-card:hover .card-entry-text {
  color: #3b82f6;
}

.status-dot {
  width: 5px;
  height: 5px;
  background: currentColor;
  box-shadow: 0 0 6px currentColor;
}

.catalog-empty {
  margin: 60px 0;
  color: #64748b;
  text-align: center;
}

@media (min-width: 1800px) {
  .catalog-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

@media (max-width: 1100px) {
  .catalog-main {
    padding: 24px;
  }

  .catalog-directory {
    width: 196px;
    flex-basis: 196px;
  }
}

@media (max-width: 960px) {
  .catalog-main {
    padding: 24px 20px;
  }

  .catalog-body {
    flex-direction: column;
  }

  .catalog-directory {
    box-sizing: border-box;
    width: 100%;
    min-height: 0;
    max-height: 35%;
    height: auto;
    flex: 0 1 190px;
  }

  .directory-children {
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
  }

  .directory-item.child {
    width: auto;
    flex: 1 1 210px;
  }

  .catalog-results {
    width: 100%;
    flex: 1 1 0;
    overflow: hidden;
  }

  .catalog-grid {
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    padding: 0;
  }

  .catalog-grid.is-loading {
    min-height: 0;
  }
}

@media (max-width: 900px) {
  .catalog-primary-nav{width:60px;padding:14px 0}
}

@media (max-width: 640px) {
  .catalog-primary-nav{width:60px}
  .catalog-topbar {
    padding: 0 16px;
  }

  .role-preview span {
    display: none;
  }

  .catalog-brand img {
    width: 92px;
  }

  .catalog-brand>span:last-child,
  .account-role {
    display: none;
  }

  .user-trigger {
    padding-right: 7px;
  }

  .catalog-main {
    padding: 22px 16px 30px;
  }

  .welcome-title {
    font-size: 20px;
  }

  .results-toolbar {
    align-items: stretch;
    flex-direction: column;
    gap: 10px;
  }

  .catalog-search {
    width: 100%;
  }

  .catalog-grid {
    grid-template-columns: 1fr;
    gap: 12px;
  }

  .catalog-card {
    height: 165px;
    padding: 16px;
  }
}

@media (max-width: 480px) {
  .catalog-topbar {
    padding: 0 10px;
  }

  .catalog-brand {
    gap: 7px;
    font-size: 12px;
  }

  .catalog-brand img {
    width: 82px;
  }

  .catalog-account {
    gap: 4px;
  }

  .user-name,
  .user-chevron {
    display: none;
  }

  .user-trigger {
    padding: 4px;
  }

  .top-icon {
    margin-right: 0;
  }

  .catalog-main {
    padding-left: 10px;
    padding-right: 10px;
  }

  .catalog-directory {
    padding: 6px;
  }

  .directory-item.child {
    flex-basis: 100%;
  }

  .catalog-card {
    height: auto;
    min-height: 158px;
  }
}
</style>
