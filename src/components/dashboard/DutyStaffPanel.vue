<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import PersonnelPhotoImage from '@/components/dashboard/PersonnelPhotoImage.vue'

export interface DutyStaffItem {
  name: string
  position: string
  phone?: string
  photoUrl?: string
  avatarText?: string
  employeeId?: string
  shift?: 'DAY' | 'NIGHT'
}

const props = withDefaults(
  defineProps<{
    staff?: DutyStaffItem[]
    shiftKey?: string
    showTitle?: boolean
  }>(),
  {
    staff: () => [],
    shiftKey: '',
    showTitle: true,
  },
)

const viewport = ref<HTMLElement | null>(null)

/**
 * 0929「线体看板-HMI」#3（用户裁定）：缺少 PE 时也要占位。
 * 占位项只给「岗位 = PE + 空照片框」，姓名/工号按真实条目的格式显示
 *（面板第三行在无值时回落为同形的虚拟工号 `1**********`）。
 * 判定兼容后端可能写的 `PFE`。
 */
const PE_POSITION_PATTERN = /^(?:PE|PFE)$/

const missingPlaceholders = computed<DutyStaffItem[]>(() => {
  if (!props.staff.length) return []
  const hasPe = props.staff.some((member) =>
    PE_POSITION_PATTERN.test(String(member.position || '').trim()),
  )
  return hasPe ? [] : [{ name: '', position: 'PE', phone: '', photoUrl: '' }]
})

const source = computed(() => {
  // ⚠️ 不再回落到硬编码示例人员（旧 demoStaff：示例人员A/B/C/D + `/assets/staff/*.png`）。
  // 客户 2026-10-08 意见 ①「未接入基层管理人员信息」的直接可见形态就是这里渲染出示例人员；
  // 后端未下发人员时保持空卡，不得用虚构人员冒充现场数据。
  const base = props.staff.length ? props.staff : []
  return missingPlaceholders.value.length ? [...base, ...missingPlaceholders.value] : base
})
const pages = computed(() => {
  const result: DutyStaffItem[][] = []
  for (let index = 0; index < source.value.length; index += 4) result.push(source.value.slice(index, index + 4))
  return result
})
const currentPage = ref(0)
let pointerStart = 0
let scrollStart = 0
let dragging = false

function scrollToPage(index: number) {
  const next = Math.max(0, Math.min(index, pages.value.length - 1))
  currentPage.value = next
  viewport.value?.scrollTo({ left: next * (viewport.value?.clientWidth ?? 0), behavior: 'smooth' })
}

function handleScroll() {
  if (!viewport.value || viewport.value.clientWidth === 0) return
  currentPage.value = Math.round(viewport.value.scrollLeft / viewport.value.clientWidth)
}

function handlePointerDown(event: PointerEvent) {
  if (!viewport.value) return
  dragging = true
  pointerStart = event.clientX
  scrollStart = viewport.value.scrollLeft
  viewport.value.setPointerCapture(event.pointerId)
}

function handlePointerMove(event: PointerEvent) {
  if (!dragging || !viewport.value) return
  viewport.value.scrollLeft = scrollStart - (event.clientX - pointerStart)
}

function handlePointerUp(event: PointerEvent) {
  if (!dragging || !viewport.value) return
  dragging = false
  viewport.value.releasePointerCapture(event.pointerId)
  scrollToPage(Math.round(viewport.value.scrollLeft / viewport.value.clientWidth))
}

function handleWheel(event: WheelEvent) {
  if (pages.value.length < 2) return
  event.preventDefault()
  scrollToPage(currentPage.value + (event.deltaY > 0 || event.deltaX > 0 ? 1 : -1))
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowRight') scrollToPage(currentPage.value + 1)
  if (event.key === 'ArrowLeft') scrollToPage(currentPage.value - 1)
}

watch(
  () => props.shiftKey,
  async () => {
    currentPage.value = 0
    await nextTick()
    viewport.value?.scrollTo({ left: 0 })
  },
)
</script>

<template>
  <section class="dashboard-panel duty-staff-panel" data-region="a4">
    <header v-if="showTitle || pages.length > 1" class="panel-title-row">
      <h2 v-if="showTitle">团队与人员</h2>
      <div v-if="pages.length > 1" class="pager" aria-label="人员分页">
        <button
          v-for="(_, index) in pages"
          :key="index"
          :class="{ active: index === currentPage }"
          :aria-label="`第 ${index + 1} 页`"
          @click="scrollToPage(index)"
        />
      </div>
    </header>
    <div
      ref="viewport"
      class="staff-viewport"
      tabindex="0"
      aria-label="当班人员，可左右拖动浏览"
      @scroll.passive="handleScroll"
      @pointerdown="handlePointerDown"
      @pointermove="handlePointerMove"
      @pointerup="handlePointerUp"
      @pointercancel="dragging = false"
      @wheel="handleWheel"
      @keydown="handleKeydown"
    >
      <div v-for="(page, pageIndex) in pages" :key="pageIndex" class="staff-page">
        <article
          v-for="member in page"
          :key="`${member.position}-${member.employeeId || member.name}`"
          class="staff-card"
          :class="{ 'has-photo': Boolean(member.photoUrl) }"
        >
          <div class="staff-copy">
            <strong>{{ member.position }}</strong>
            <span>{{ member.name }}</span>
            <small>{{ member.phone || member.employeeId }}</small>
          </div>
          <PersonnelPhotoImage
            :src="member.photoUrl || ''"
            alt=""
            :draggable="false"
            fallback-class="avatar-fallback"
            :fallback-text="member.avatarText || member.position.slice(0, 1)"
            empty-when-missing
          />
        </article>
      </div>
    </div>
  </section>
</template>

<style scoped>
.duty-staff-panel {
  padding: 14px 16px 16px;
}
.panel-title-row {
  height: 34px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}
h2 {
  margin: 0;
  color: #f3f8ff;
  font-size: 22px;
  line-height: 1;
  font-weight: 650;
}
.pager {
  display: flex;
  gap: 7px;
}
.pager button {
  width: 18px;
  height: 5px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: #214465;
  cursor: pointer;
}
.pager button.active {
  background: #04c8ef;
  box-shadow: 0 0 8px #04c8ef;
}
.staff-viewport {
  height: 100%;
  display: flex;
  overflow-x: auto;
  overflow-y: hidden;
  scroll-snap-type: x mandatory;
  scrollbar-width: none;
  touch-action: pan-y;
  cursor: grab;
  outline: none;
}
.panel-title-row + .staff-viewport {
  height: calc(100% - 34px);
}
.staff-viewport:active {
  cursor: grabbing;
}
.staff-viewport::-webkit-scrollbar {
  display: none;
}
.staff-page {
  flex: 0 0 100%;
  min-width: 100%;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 10px;
  scroll-snap-align: start;
}
.staff-card {
  min-width: 0;
  min-height: 0;
  display: grid;
  /*
   * 2026-09-30 用户口径（线体看板-HMI / 线体看板-通用 两块看板）：
   * 「图片区域 staff-copy 的右边 padding 调整为 1，占父容器的比例调整为 60%，旁边图片 40%」。
   * 改前是 `minmax(0,1fr) 94px`（图片固定 94px，约等于 39%）—— 现在写死 **60% / 40%** 的比例，
   * 图片宽度交给这一列（`img/.avatar-fallback` 由 94px 改成 100%），两块看板同一条比例。
   * ⚠️ 比例用百分比而不是 `minmax(...)` + 固定 px：卡片宽由面板宽决定（HMI / 通用两块面板宽不同），
   *    固定 px 会让两块看板上图片占比一个大一个小。
   */
  grid-template-columns: 60% 40%;
  overflow: hidden;
  border: 1px solid #075e9a;
  border-radius: 9px;
  background: linear-gradient(135deg, rgba(9, 44, 82, 0.92), rgba(3, 15, 33, 0.96));
  box-shadow: inset 0 0 18px rgba(0, 113, 205, 0.12);
}
.staff-copy {
  min-width: 0;
  /* 2026-09-30 用户口径：「staff-copy 文字居中」（与上一条 60%/40%、右 padding 1px 同轮）。 */
  text-align: center;
  /* 右边 padding 8 → **1px**（同一条用户口径）：省下的 ~7px 全部给文字，手机号 19px × 11 位更不容易被截。
     ⚠️ HMI 侧另有一组 `padding: 8px 10px` 的覆盖（`ProductionDashboardRenderer.vue` 的 `.hmi-staff-panel`），
     那边同样要写成右边 1px，否则两块看板不一致。 */
  padding: 15px 1px 12px 14px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 5px;
}
.staff-copy strong {
  color: #f4f8ff;
  font-size: 22px;
  line-height: 1;
}
.staff-copy span {
  overflow: hidden;
  color: #e6f1ff;
  font-size: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.staff-copy small {
  overflow: hidden;
  color: #92abc3;
  /* 2026-09-27 用户裁定（第二轮）：“手机号字体再加大 3 个字号”，并给出确定值 **19px**。
     13px → 16px（第一轮）→ **19px**（第二轮）；可用文字宽 132 布局px
     （copy 列 154px − 左右 padding 22px），11 位号码在 19px 下约 116px，四档均不截断。
     HMI 模板（.hmi-staff-panel）同步为 19px，两套模板最终一致。 */
  font-size: 19px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.staff-card img,
.avatar-fallback {
  /* 宽度交给 `.staff-card` 的 40% 那一列（改前写死 94px）。 */
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 96px;
  /* 保留整张人员照片，避免头像区域裁掉照片边缘。 */
  object-fit: contain;
  align-self: stretch;
  user-select: none;
}
.staff-card img {
  /* 有真实用户照片时去掉头像区域底色，让照片本身自然显示。 */
  background: transparent;
}
.staff-card.has-photo {
  background: transparent;
}
.avatar-fallback {
  background: #061731;
}
.avatar-fallback {
  display: grid;
  place-items: center;
  color: #75dcff;
  font-size: 30px;
  font-weight: 700;
}
</style>
