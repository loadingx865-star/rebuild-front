<script setup lang="ts">
import IconFilterFilled from "@tabler/icons-vue/dist/esm/icons/IconFilterFilled.mjs";
import IconArrowsMaximize from "@tabler/icons-vue/dist/esm/icons/IconArrowsMaximize.mjs";
import IconArrowsMinimize from "@tabler/icons-vue/dist/esm/icons/IconArrowsMinimize.mjs";
import IconHomeFilled from "@tabler/icons-vue/dist/esm/icons/IconHomeFilled.mjs";
import IconLogout from "@tabler/icons-vue/dist/esm/icons/IconLogout.mjs";
import IconMenu2 from "@tabler/icons-vue/dist/esm/icons/IconMenu2.mjs";
import IconCategoryFilled from "@tabler/icons-vue/dist/esm/icons/IconCategoryFilled.mjs";
import IconUserFilled from "@tabler/icons-vue/dist/esm/icons/IconUserFilled.mjs";
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import LogoutConfirmDialog from "@/components/common/LogoutConfirmDialog.vue";
import {
  portalEntryForPath,
  buildPortalEditLocation,
} from "@/config/portalEntries";
import { useAuthStore } from "@/store";
import {
  enterDisplayFullscreen,
  exitDisplayFullscreen,
  isDisplayFullscreenActive,
  onDisplayFullscreenChange,
} from "@/utils/displayFullscreen";

const LOAD_TIME_WARN_MS = 5 * 60_000;
const LOAD_TIME_CRITICAL_MS = 10 * 60_000;

const props = withDefaults(
  defineProps<{
    dateParts?: { date: string; weekday: string };
    timeLabel?: string;
    loadedAt?: string | null;
    /** @deprecated 保留兼容；时效提示已改为加载时间着色 */
    stale?: boolean;
    /** @deprecated 保留兼容；时效提示已改为加载时间着色 */
    staleMinutes?: number;
    showExitFullscreen?: boolean;
    /**
     * 非目录看板也显示右上角的蓝色圆形按钮 + 悬浮按钮组
     * （2026-11-05：工单WIP明细页要求「和其他看板页面一样鼠标悬浮展示按钮组」）。
     */
    showToolbar?: boolean;
    /** 悬浮按钮组里隐藏「筛选」（明细页没有目录筛选弹窗）。 */
    hideFilterAction?: boolean;
  }>(),
  {
    dateParts: () => ({ date: "—", weekday: "" }),
    timeLabel: "—",
    loadedAt: null,
    stale: false,
    staleMinutes: 5,
    showExitFullscreen: false,
    showToolbar: false,
    hideFilterAction: false,
  },
);

const emit = defineEmits<{
  exitFullscreen: [];
}>();

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const toolbar = ref<HTMLElement | null>(null);
const toolbarTrigger = ref<HTMLButtonElement | null>(null);
const toolbarExpanded = ref(false);
const fullscreen = ref(false);
const logoutConfirmOpen = ref(false);
let collapseTimer: ReturnType<typeof setTimeout> | undefined;
let removeFullscreenListener: (() => void) | undefined;

const isCatalogDashboard = computed(() =>
  Boolean(portalEntryForPath(route.path)),
);
/** 蓝色圆形按钮 + 悬浮按钮组：目录看板默认有，其他页可用 `show-toolbar` 打开。 */
const hasFloatingToolbar = computed(() => isCatalogDashboard.value || props.showToolbar);
const toolbarVisible = computed(() => hasFloatingToolbar.value && !fullscreen.value);
const accountName = computed(
  () => authStore.displayName || authStore.userProfile?.account || "管理员",
);
const accountInitial = computed(
  () => accountName.value.trim().slice(0, 1).toUpperCase() || "A",
);

function syncFullscreenState(): void {
  fullscreen.value = isDisplayFullscreenActive();
  if (fullscreen.value) collapseToolbar();
}

function cancelCollapse(): void {
  if (collapseTimer) clearTimeout(collapseTimer);
  collapseTimer = undefined;
}

function expandToolbar(): void {
  cancelCollapse();
  toolbarExpanded.value = true;
}

function collapseToolbar(): void {
  cancelCollapse();
  if (
    toolbar.value?.contains(document.activeElement) &&
    document.activeElement !== toolbarTrigger.value
  ) {
    toolbarTrigger.value?.focus();
  }
  toolbarExpanded.value = false;
}

function scheduleCollapse(): void {
  cancelCollapse();
  collapseTimer = setTimeout(collapseToolbar, 400);
}

function closeToolbarOnOutsideClick(event: PointerEvent): void {
  if (!toolbar.value?.contains(event.target as Node)) collapseToolbar();
}

function closeToolbarOnBlur(event: FocusEvent): void {
  if (!toolbar.value?.contains(event.relatedTarget as Node | null))
    scheduleCollapse();
}

function closeToolbarOnEscape(): void {
  collapseToolbar();
  toolbarTrigger.value?.focus();
}

function dashboardStage(): HTMLElement | null {
  return document.querySelector(".dashboard-stage");
}

async function toggleFullscreen(): Promise<void> {
  if (isDisplayFullscreenActive()) {
    await exitDisplayFullscreen();
    syncFullscreenState();
    return;
  }
  collapseToolbar();
  if (dashboardStage())
    await enterDisplayFullscreen(dashboardStage() as HTMLElement);
  syncFullscreenState();
}

async function editFilters(): Promise<void> {
  collapseToolbar();
  void router.push(buildPortalEditLocation(route.path, route.query));
}

async function returnToCatalog(): Promise<void> {
  collapseToolbar();
  await exitDisplayFullscreen();
  await router.push("/dashboards");
}

function askToLogout(): void {
  collapseToolbar();
  logoutConfirmOpen.value = true;
}

const now = ref(Date.now());
let clockTimer: ReturnType<typeof setInterval> | null = null;

onMounted(() => {
  clockTimer = setInterval(() => {
    now.value = Date.now();
  }, 1_000);
  removeFullscreenListener = onDisplayFullscreenChange(syncFullscreenState);
  document.addEventListener("pointerdown", closeToolbarOnOutsideClick);
  syncFullscreenState();
});

onUnmounted(() => {
  if (clockTimer !== null) {
    clearInterval(clockTimer);
    clockTimer = null;
  }
  cancelCollapse();
  removeFullscreenListener?.();
  removeFullscreenListener = undefined;
  document.removeEventListener("pointerdown", closeToolbarOnOutsideClick);
});

/**
 * 2026-11-04 用户反馈：「时间未加载成功时 update-time / header-time 也不要显示」。
 *
 * 以前数据还没到时右上角是两行占位——日期「—」+「数据加载时间 ——」，看起来像「加载失败」。
 * 现在只要拿不到可解析的加载时间，整块 `.update-time.header-time` 直接不渲染，等真实时间到了再出现。
 * 右上角功能菜单按钮在旁边的 `.header-time-toolbar-anchor` 里，不受影响，位置也不会跳。
 */
const hasLoadTime = computed(() => {
  if (!props.loadedAt) return false;
  return Number.isFinite(Date.parse(props.loadedAt));
});

const loadAgeMs = computed(() => {
  const timestamp = props.loadedAt ? Date.parse(props.loadedAt) : Number.NaN;
  if (!Number.isFinite(timestamp)) return 0;
  void now.value;
  return Math.max(0, Date.now() - timestamp);
});

const loadTimeTone = computed(() => {
  if (loadAgeMs.value > LOAD_TIME_CRITICAL_MS) return "critical";
  if (loadAgeMs.value > LOAD_TIME_WARN_MS) return "warning";
  return "normal";
});
</script>

<template>
  <div
    class="header-right-actions"
    :class="{ 'with-floating-toolbar': hasFloatingToolbar }"
  >
    <slot name="leading" />
    <div class="header-time-toolbar-anchor">
      <div v-if="hasLoadTime" class="update-time header-time">
        <div class="header-time__date">
          <span>{{ dateParts.date }}</span>
          <span v-if="dateParts.weekday" class="header-time__weekday">
            {{ dateParts.weekday }}
          </span>
        </div>
        <div class="header-time__load">
          <span class="header-time__label">数据加载时间</span>
          <time
            :datetime="loadedAt ?? undefined"
            :class="{
              'is-load-warning': loadTimeTone === 'warning',
              'is-load-critical': loadTimeTone === 'critical',
            }"
          >
            {{ timeLabel }}
          </time>
        </div>
      </div>
      <nav
        v-if="toolbarVisible"
        ref="toolbar"
        class="floating-toolbar"
        :class="{ expanded: toolbarExpanded }"
        role="toolbar"
        aria-label="看板操作"
        @mouseenter="expandToolbar"
        @mouseleave="scheduleCollapse"
        @focusin="expandToolbar"
        @focusout="closeToolbarOnBlur"
        @keydown.esc.stop="closeToolbarOnEscape"
      >
        <button
          ref="toolbarTrigger"
          type="button"
          class="toolbar-trigger"
          :aria-expanded="toolbarExpanded"
          :aria-label="toolbarExpanded ? '收起功能菜单' : '展开功能菜单'"
          :data-tooltip="toolbarExpanded ? '收起功能菜单' : '展开功能菜单'"
          @click="toolbarExpanded ? collapseToolbar() : expandToolbar()"
        >
          <IconCategoryFilled :size="34" aria-hidden="true" />
        </button>
        <div class="toolbar-content" :aria-hidden="!toolbarExpanded">
          <button
            type="button"
            class="tool-icon power-icon"
            aria-label="退出登录"
            data-tooltip="退出登录"
            title="退出登录"
            :tabindex="toolbarExpanded ? 0 : -1"
            @click="askToLogout"
          >
            <IconLogout :size="28" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="tool-icon"
            :aria-label="fullscreen ? '退出全屏' : '全屏显示'"
            :data-tooltip="fullscreen ? '退出全屏' : '全屏显示'"
            :title="fullscreen ? '退出全屏' : '全屏显示'"
            :tabindex="toolbarExpanded ? 0 : -1"
            @click="toggleFullscreen"
          >
            <IconArrowsMinimize
              v-if="fullscreen"
              :size="22"
              aria-hidden="true"
            /><IconArrowsMaximize v-else :size="28" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="tool-icon"
            aria-label="返回看板入口"
            data-tooltip="返回"
            title="返回看板入口"
            :tabindex="toolbarExpanded ? 0 : -1"
            @click="returnToCatalog"
          >
            <IconHomeFilled :size="28" aria-hidden="true" />
          </button>
          <template v-if="!hideFilterAction">
            <span class="tool-divider" aria-hidden="true" />
            <button
              type="button"
              class="tool-icon"
              aria-label="编辑筛选条件"
              data-tooltip="筛选"
              title="筛选"
              :tabindex="toolbarExpanded ? 0 : -1"
              @click="editFilters"
            >
              <IconFilterFilled :size="28" aria-hidden="true" />
            </button>
          </template>
          <span class="tool-divider" aria-hidden="true" />
          <div class="user-info" :title="accountName" aria-label="当前登录用户">
            <span class="user-avatar">
              <!-- {{ accountInitial }} -->
              <IconUserFilled :size="28" aria-hidden="true" />
            </span>
            <span class="user-name">{{ accountName }}</span>
          </div>
        </div>
      </nav>
    </div>
    <button
      v-if="showExitFullscreen && !isCatalogDashboard"
      type="button"
      class="exit-fullscreen-btn"
      title="退出全屏"
      aria-label="退出全屏"
      @click="emit('exitFullscreen')"
    >
      <IconArrowsMinimize
        class="exit-fullscreen-btn__icon"
        :size="18"
        stroke="1.75"
        aria-hidden="true"
      />
    </button>
    <slot name="trailing" />
  </div>
  <LogoutConfirmDialog
    :open="logoutConfirmOpen"
    @close="logoutConfirmOpen = false"
  />
</template>

<style scoped>
.header-right-actions {
  --dash-font-header: 20px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  min-width: 0;
}
.header-right-actions.with-floating-toolbar {
  flex: 0 0 auto;
  width: max-content;
  overflow: visible;
}
.header-time-toolbar-anchor {
  position: relative;
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  width: max-content;
  overflow: visible;
  transform: translateY(12%);
}
.floating-toolbar {
  position: relative;
  margin-left: 20px;
  display: flex;
  flex: 0 0 auto;
  flex-direction: row-reverse;
  align-items: center;
  text-align: center;
  padding: 0 8px;
  /* border: 1px solid rgba(59, 130, 246, 0.35); */
  border-radius: 30px;
  /* background: rgba(11, 17, 26, 0.75); */
  /* box-shadow:
    0 8px 32px rgba(0, 0, 0, 0.5),
    inset 0 1px 0 rgba(255, 255, 255, 0.05);
  -webkit-backdrop-filter: blur(16px);
  backdrop-filter: blur(16px); */
  transition: padding 0.4s cubic-bezier(0.25, 0.8, 0.25, 1);
}

.toolbar-trigger,
.tool-icon {
  position: relative;
  display: inline-flex;
  flex: 0 0 60px;
  align-items: center;
  justify-content: center;
  width: 60px;
  height: 60px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  color: #a0aec0;
  background: transparent;
  cursor: pointer;
  transition:
    color 0.25s,
    background-color 0.25s,
    transform 0.25s,
    box-shadow 0.25s;
}
.toolbar-trigger {
  color: #ffffff;
  border-radius: 50%;
  background: url("../../assets/images/common/header-button-bg.png") no-repeat;
  background-size: 100% 100%;
  transition: none;
}
.toolbar-trigger:hover {
  color: #00e5ff;
  /* background: rgba(59, 130, 246, 0.2); */
}
.toolbar-content {
  position: absolute;
  right: 0;
  top: 0;
  z-index: 99;
  display: flex;
  align-items: center;
  gap: 0;
  max-width: 0;
  margin-left: 0;
  opacity: 0;
  overflow: hidden;
  pointer-events: none;
  white-space: nowrap;
  transition:
    max-width 0.4s cubic-bezier(0.25, 0.8, 0.25, 1),
    opacity 0.4s,
    margin-left 0.4s;
  background: #000;
  border-radius: 30px;
  border: 1px solid rgba(59, 130, 246, 0.35);
  /* transform: translateY(12%); */
}
.toolbar-content > * + * {
  margin-left: 10px;
}
.floating-toolbar.expanded .toolbar-content {
  max-width: 580px;
  /* margin-right: 10px; */
  padding: 0 14px;
  opacity: 1;
  overflow: hidden;
  pointer-events: auto;
}
.floating-toolbar.expanded .tool-icon,
.floating-toolbar.expanded .user-info,
.floating-toolbar.expanded .tool-divider {
  flex-shrink: 0;
}
.tool-icon:hover,
.tool-icon:focus-visible {
  color: #00e5ff;
  background: rgba(59, 130, 246, 0.25);
  /* transform: translateY(-3px); */
  box-shadow: 0 6px 16px rgba(59, 130, 246, 0.35);
}
.toolbar-trigger:focus-visible,
.tool-icon:focus-visible {
  outline: 1px solid #00e5ff;
  outline-offset: 2px;
}
.toolbar-trigger::after,
.tool-icon::after {
  content: attr(data-tooltip);
  position: absolute;
  top: calc(100% + 12px);
  left: 50%;
  z-index: 2;
  padding: 6px 12px;
  border: 1px solid rgba(59, 130, 246, 0.4);
  border-radius: 6px;
  color: #ffffff;
  background: rgba(15, 23, 42, 0.95);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
  font-size: 12px;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transform: translateX(-50%) translateY(-6px);
  transition:
    opacity 0.25s,
    transform 0.25s;
}
.toolbar-trigger::after {
  transition: none;
}
.toolbar-trigger:is(:hover, :focus-visible)::after,
.tool-icon:is(:hover, :focus-visible)::after {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}
.tool-divider {
  flex: 0 0 1px;
  width: 1px;
  height: 30px;
  margin: 0 6px;
  background: rgba(255, 255, 255, 0.1);
}
.user-info {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
  max-width: 240px;
  height: 48px;
  border-radius: 24px;
  background: rgba(255, 255, 255, 0.06);
}
.user-avatar {
  display: grid;
  flex: 0 0 40px;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  color: #fff;
  background: linear-gradient(135deg, #3b82f6, #06b6d4);
  font-size: 14px;
  font-weight: 700;
}
.user-name {
  overflow: hidden;
  color: #e0e7ff;
  font-size: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.power-icon {
  color: #ef4444;
}
.power-icon:hover,
.power-icon:focus-visible {
  color: #ff6666;
  background: rgba(239, 68, 68, 0.2);
  box-shadow: 0 6px 16px rgba(239, 68, 68, 0.3);
}
.header-time {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
  min-width: 0;
  text-align: right;
  line-height: 1.35;
  color: inherit;
  color: #d4e3f2;
  font-size: var(--dash-font-header);
  min-width: 220px;
  overflow: visible;
  text-overflow: clip;
  flex-shrink: 0;
}

.update-time {
  color: #d4e3f2;
  font-size: var(--dash-font-header);
  min-width: 220px;
  overflow: visible;
  text-overflow: clip;
  flex-shrink: 0;
}

.header-time__date {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  color: inherit;
  font-size: 1em;
  font-weight: 600;
  white-space: nowrap;
}
.header-time__weekday {
  color: color-mix(in srgb, var(--text-secondary) 82%, transparent);
  font-size: 0.8125em;
  font-weight: 500;
}
.header-time__load {
  display: flex;
  align-items: baseline;
  justify-content: flex-end;
  gap: 6px;
  white-space: nowrap;
}
.header-time__label {
  color: color-mix(in srgb, var(--text-secondary) 76%, transparent);
  font-size: 0.8125em;
  font-weight: 500;
}
.header-time__load time {
  color: inherit;
  font-size: 1em;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.header-time__load time.is-load-warning {
  color: var(--accent-orange);
}
.header-time__load time.is-load-critical {
  color: var(--accent-red);
}
.exit-fullscreen-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 6px;
  color: color-mix(in srgb, var(--text-secondary) 52%, transparent);
  background: transparent;
  cursor: pointer;
  opacity: 0.62;
  transition:
    color 0.15s ease,
    opacity 0.15s ease,
    background-color 0.15s ease;
}
.exit-fullscreen-btn__icon {
  display: block;
}
.exit-fullscreen-btn:hover {
  color: color-mix(in srgb, var(--text-secondary) 78%, transparent);
  background: color-mix(in srgb, var(--text-secondary) 8%, transparent);
  opacity: 0.92;
}
.exit-fullscreen-btn:focus-visible {
  outline: 1px solid color-mix(in srgb, var(--text-secondary) 35%, transparent);
  outline-offset: 2px;
}
</style>
