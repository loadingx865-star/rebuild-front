<script setup lang="ts">
/**
 * 自定义 Combobox 组件
 * ----------------------------------------------------------------------------
 * 解决两个核心问题：
 *   1. HTML5 <datalist> 在 input 已有值时, 浏览器会自动过滤 datalist 选项
 *      (只显示与当前值相关的项, 其它项需先清空才能看到)
 *   2. 浏览器原生下拉框无法匹配深色主题样式
 *
 * 功能特性:
 *   - 支持下拉选择 + 手动输入 (与 HTML5 datalist 等价)
 *   - 点击已选值时, 始终显示完整选项列表 (修复二次点击只显示已选项的 bug)
 *   - 自定义下拉面板, 与当前 SMT 贴片生产达成看板深蓝主题完全一致
 *   - 键盘导航: ↑↓ 选择, Enter 确认, Esc 关闭
 *   - 鼠标悬停/选中态有视觉反馈
 *   - 支持 disabled 状态
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  bindDropdownAnchorListeners,
  measureDropdownAnchorPlacement,
  type DropdownPlacement,
} from '@/composables/useDropdownAnchorPlacement'

interface Props {
  modelValue: string
  options: string[]
  /** 下拉选项加载中（在下拉面板内展示转圈，无文案）。 */
  optionsLoading?: boolean
  placeholder?: string
  disabled?: boolean
  /** Whether the field accepts free-form text in addition to option selection. */
  allowInput?: boolean
  /** 允许输入关键字过滤下拉选项，但不接受未在 options 中的自由文本（须点选）。 */
  searchable?: boolean
  /** 长选项完整展示（不截断）；默认换行，配合 containFullText 时为单行横向滚动。 */
  preserveFullText?: boolean
  /** 与 preserveFullText 联用：限定在控件宽度内，单行横向滚动（Portal 筛选面板）。 */
  containFullText?: boolean
  /** 自定义 id (用于 label htmlFor 绑定) */
  inputId?: string
  /**
   * 「无匹配选项」时的补充提示（第二行小字）。
   * 用于向用户说明**候选为什么为空/该怎么补**，例如「候选按上游条件裁剪，可核对：基地 → 账套 → 制造部 → 车间」。
   */
  emptyHint?: string
}

const props = withDefaults(defineProps<Props>(), {
  placeholder: '请输入或选择',
  disabled: false,
  allowInput: true,
  searchable: false,
  optionsLoading: false,
  preserveFullText: false,
  containFullText: false,
  inputId: undefined,
  emptyHint: undefined,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  change: [value: string]
}>()

/** 下拉面板开关 */
const isOpen = ref(false)
/** 当前 hover 的选项索引 */
const hoverIndex = ref(-1)
/** 内部输入框的 DOM 引用 */
const inputEl = ref<HTMLInputElement | null>(null)
/** 单行滚动展示层（containFullText 模式） */
const displayEl = ref<HTMLElement | null>(null)
/** 下拉面板的 DOM 引用 */
const dropdownEl = ref<HTMLElement | null>(null)
const dropdownPlacement = ref<DropdownPlacement>('down')
const dropdownMaxHeight = ref(240)
let unbindDropdownAnchorListeners: (() => void) | undefined

function syncDropdownPlacement() {
  if (!controlEl.value) return
  const metrics = measureDropdownAnchorPlacement(controlEl.value)
  dropdownPlacement.value = metrics.placement
  dropdownMaxHeight.value = metrics.maxHeight
}

/** 用户手动输入的搜索文本 (仅用于过滤, 不影响显示值) */
const searchText = ref('')
/** searchable 模式下是否正在输入筛选关键字（未从列表确认） */
const isSearching = ref(false)
/** searchable 模式下输入框草稿，与 modelValue 解耦直至点选 */
const draftInput = ref('')

const canTypeInInput = computed(() => props.allowInput || props.searchable)

const useScrollDisplay = computed(() => props.preserveFullText && props.containFullText)

const displayInputValue = computed(() => {
  if (props.searchable && isSearching.value) {
    return draftInput.value
  }
  return props.modelValue
})

/**
 * 过滤后的选项列表
 * - 如果用户输入了文字, 按输入文字过滤
 * - 如果用户没输入 (空), 显示所有选项
 * - 过滤时大小写不敏感 + 支持中文字符匹配
 */
const filteredOptions = computed(() => {
  const search = searchText.value.trim().toLowerCase()
  if (!search) {
    return props.options
  }
  return props.options.filter((opt) =>
    opt.toLowerCase().includes(search),
  )
})

/** 当前是否显示下拉 */
const showDropdown = computed(() => isOpen.value && !props.disabled)

function openDropdown() {
  if (props.disabled) return
  isOpen.value = true
  hoverIndex.value = -1
  // 清空搜索文本, 显示所有选项 (修复: 点击已选值时只显示已选项的 bug)
  searchText.value = ''
  if (props.searchable && !props.allowInput) {
    draftInput.value = props.modelValue
  }
  nextTick(() => syncDropdownPlacement())
}

/** 关闭下拉面板 */
function closeDropdown() {
  isOpen.value = false
  hoverIndex.value = -1
  if (props.searchable && !props.allowInput && isSearching.value) {
    isSearching.value = false
    draftInput.value = props.modelValue
    searchText.value = ''
  }
}

/** 选中后将可见区域滚到文本开头，避免长标签只看到尾部。 */
function scrollDisplayToStart() {
  nextTick(() => {
    const el = displayEl.value ?? inputEl.value
    if (el) el.scrollLeft = 0
  })
}

/** 选择某个选项 */
function selectOption(value: string) {
  emit('update:modelValue', value)
  emit('change', value)
  isSearching.value = false
  draftInput.value = value
  searchText.value = ''
  // 同步更新 input 的显示值
  if (inputEl.value) {
    inputEl.value.value = value
  }
  closeDropdown()
  scrollDisplayToStart()
  if (useScrollDisplay.value) {
    displayEl.value?.focus()
    return
  }
  // 选择后保持焦点在 input 上, 便于继续操作
  inputEl.value?.focus()
}

/** input 的 input 事件 - 用户手动输入 */
function handleInput(event: Event) {
  const value = (event.target as HTMLInputElement).value
  searchText.value = value
  if (props.searchable && !props.allowInput) {
    isSearching.value = true
    draftInput.value = value
  } else {
    emit('update:modelValue', value)
  }
  // 用户输入时自动打开下拉, 显示过滤结果
  if (!isOpen.value) {
    isOpen.value = true
    hoverIndex.value = -1
  }
}

/** 仅当指针直接在 input 上按下时才允许 click 打开下拉（避免点 label 等间接激活）。 */
let pendingDirectPointerOpen = false

/** input 的 click 事件 - 打开下拉 (修复二次点击 bug 的关键) */
function handlePointerDown(event: PointerEvent) {
  pendingDirectPointerOpen = event.target === inputEl.value
}

function handleClick(event: MouseEvent) {
  if (event.target !== inputEl.value || !pendingDirectPointerOpen) {
    pendingDirectPointerOpen = false
    return
  }
  pendingDirectPointerOpen = false
  openDropdown()
  if (canTypeInInput.value) {
    setTimeout(() => inputEl.value?.select(), 0)
  }
}

function handleDisplayPointerDown(event: PointerEvent) {
  pendingDirectPointerOpen = event.currentTarget === displayEl.value
}

function handleDisplayClick(event: MouseEvent) {
  if (event.currentTarget !== displayEl.value || !pendingDirectPointerOpen) {
    pendingDirectPointerOpen = false
    return
  }
  pendingDirectPointerOpen = false
  openDropdown()
}

/** 键盘导航 */
function handleKeydown(event: KeyboardEvent) {
  if (props.disabled) return

  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      if (!isOpen.value) {
        openDropdown()
      }
      hoverIndex.value = Math.min(
        hoverIndex.value + 1,
        filteredOptions.value.length - 1,
      )
      scrollToHovered()
      break
    case 'ArrowUp':
      event.preventDefault()
      if (!isOpen.value) {
        openDropdown()
      }
      hoverIndex.value = Math.max(hoverIndex.value - 1, 0)
      scrollToHovered()
      break
    case 'Enter':
      if (isOpen.value) {
        event.preventDefault()
        if (hoverIndex.value >= 0) {
          const option = filteredOptions.value[hoverIndex.value]
          if (option !== undefined) {
            selectOption(option)
          }
        } else if (
          props.searchable
          && !props.allowInput
          && filteredOptions.value.length === 1
        ) {
          selectOption(filteredOptions.value[0]!)
        } else if (!props.allowInput) {
          closeDropdown()
        } else {
          isOpen.value = false
        }
      } else {
        isOpen.value = false
      }
      break
    case 'Escape':
      /*
       * Escape 只在**下拉真的开着**时消费，并且必须 `stopPropagation()`：
       * `FilterPanel` 在 `document` 上挂了 keydown → Escape 关掉整个筛选面板，
       * 只 `preventDefault()` 不阻止冒泡的话，按一次返回键会「先关下拉、再顺手把面板也关了」。
       * 下拉没开时不消费，让 Escape 正常冒泡去关面板（第二次按 = 关面板，符合直觉）。
       */
      if (isOpen.value) {
        event.preventDefault()
        event.stopPropagation()
        closeDropdown()
      }
      break
    case 'Tab':
      closeDropdown()
      break
    default:
      // 其它按键 (字母/数字/中文) 不做特殊处理, 保持默认
      break
  }
}

/** 滚动到 hover 的选项 */
function scrollToHovered() {
  nextTick(() => {
    if (dropdownEl.value && hoverIndex.value >= 0) {
      const hoveredEl = dropdownEl.value.querySelector<HTMLElement>(
        `[data-index="${hoverIndex.value}"]`,
      )
      if (hoveredEl) {
        hoveredEl.scrollIntoView({ block: 'nearest' })
      }
    }
  })
}

const controlEl = ref<HTMLElement | null>(null)

/** 点击外部关闭下拉（capture 阶段，避免父级 @click.stop 拦截冒泡） */
function handleClickOutside(event: MouseEvent) {
  const target = event.target as Node
  if (controlEl.value?.contains(target)) return
  closeDropdown()
}

/** 绑定/解绑全局点击事件 */
watch(isOpen, (open) => {
  if (open) {
    document.addEventListener('mousedown', handleClickOutside, true)
    nextTick(() => {
      if (!controlEl.value) return
      syncDropdownPlacement()
      unbindDropdownAnchorListeners?.()
      unbindDropdownAnchorListeners = bindDropdownAnchorListeners(controlEl.value, syncDropdownPlacement)
    })
  } else {
    document.removeEventListener('mousedown', handleClickOutside, true)
    unbindDropdownAnchorListeners?.()
    unbindDropdownAnchorListeners = undefined
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', handleClickOutside, true)
  unbindDropdownAnchorListeners?.()
})

/** 同步外部 modelValue 变化到 input (父组件重置时需要) */
watch(
  () => props.modelValue,
  (newValue) => {
    if (!isSearching.value) {
      draftInput.value = newValue
    }
    if (inputEl.value && inputEl.value.value !== newValue && !isSearching.value) {
      inputEl.value.value = newValue
    }
    scrollDisplayToStart()
  },
)
</script>

<template>
  <div
    ref="controlEl"
    class="combobox"
    :class="{
      'is-open': showDropdown,
      'is-disabled': disabled,
      'is-preserve-full-text': preserveFullText,
      'is-contain-full-text': preserveFullText && containFullText,
    }"
  >
    <div
      v-if="useScrollDisplay"
      :id="inputId"
      ref="displayEl"
      class="combobox-input combobox-input-display"
      :class="{ 'is-placeholder': !displayInputValue, 'is-disabled': disabled }"
      :title="modelValue || undefined"
      tabindex="0"
      role="combobox"
      :aria-expanded="showDropdown"
      :aria-disabled="disabled"
      @pointerdown="handleDisplayPointerDown"
      @click="handleDisplayClick"
      @keydown="handleKeydown"
    >
      <span class="combobox-input-display-text">{{ displayInputValue || placeholder }}</span>
    </div>
    <input
      v-else
      :id="inputId"
      ref="inputEl"
      type="text"
      class="combobox-input"
      :value="displayInputValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :readonly="!canTypeInInput"
      :title="modelValue || undefined"
      autocomplete="off"
      spellcheck="false"
      @input="handleInput"
      @pointerdown="handlePointerDown"
      @click="handleClick"
      @keydown="handleKeydown"
    />
    <svg
      class="combobox-caret"
      viewBox="0 0 24 24"
      width="12"
      height="12"
      aria-hidden="true"
    >
      <path fill="currentColor" d="M7 10l5 5 5-5z" />
    </svg>

    <Transition name="combobox-dropdown">
      <div
        v-if="showDropdown"
        ref="dropdownEl"
        class="combobox-dropdown"
        :class="{ 'combobox-dropdown--up': dropdownPlacement === 'up' }"
        :style="{ maxHeight: `${dropdownMaxHeight}px` }"
        role="listbox"
      >
        <div
          v-if="optionsLoading"
          class="combobox-loading"
          aria-busy="true"
        >
          <span class="combobox-spinner" aria-hidden="true" />
        </div>
        <div
          v-else-if="filteredOptions.length === 0"
          class="combobox-empty"
        >
          <span class="combobox-empty-title">无匹配选项</span>
          <span
            v-if="emptyHint"
            class="combobox-empty-hint"
          >{{ emptyHint }}</span>
        </div>
        <div
          v-for="(opt, idx) in filteredOptions"
          :key="opt"
          class="combobox-option"
          :class="{
            'is-active': opt === modelValue,
            'is-hover': idx === hoverIndex,
          }"
          :data-index="idx"
          role="option"
          :aria-selected="opt === modelValue"
          @mousedown.prevent="selectOption(opt)"
          @mouseenter="hoverIndex = idx"
        >
          <span class="combobox-option-text">{{ opt }}</span>
          <svg
            v-if="opt === modelValue"
            class="combobox-option-check"
            viewBox="0 0 24 24"
            width="14"
            height="14"
            aria-hidden="true"
          >
            <path
              fill="currentColor"
              d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"
            />
          </svg>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.combobox {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
}

.combobox-input {
  width: 100%;
  height: 36px;
  padding: 0 30px 0 10px;
  background: var(--card-bg, rgba(10, 30, 61, 0.35));
  border: 1px solid var(--border-color, rgba(0, 212, 255, 0.25));
  border-radius: 6px;
  color: var(--text-primary, #ffffff);
  font-size: 13px;
  font-family: inherit;
  box-sizing: border-box;
  outline: none;
  cursor: pointer;
  transition: border-color 0.2s, box-shadow 0.2s, background 0.2s;
  -webkit-appearance: none;
  -moz-appearance: none;
  appearance: none;
}

.combobox-input::placeholder {
  color: var(--text-muted, #6ba3d6);
  font-size: 12px;
}

.combobox:hover:not(.is-disabled) .combobox-input {
  border-color: var(--border-hover, rgba(0, 212, 255, 0.5));
}

.combobox.is-open .combobox-input {
  border-color: var(--accent-cyan, #00d4ff);
  box-shadow: 0 0 0 2px rgba(0, 212, 255, 0.18);
  background: var(--card-bg-solid, rgba(10, 30, 61, 0.5));
}

.combobox.is-disabled .combobox-input {
  opacity: 0.5;
  cursor: not-allowed;
  background: rgba(13, 25, 41, 0.4);
}

.combobox-caret {
  position: absolute;
  right: 10px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--text-muted, #6ba3d6);
  pointer-events: none;
  transition: transform 0.2s ease, color 0.2s ease;
}

.combobox.is-open .combobox-caret {
  transform: translateY(-50%) rotate(180deg);
  color: var(--accent-cyan, #00d4ff);
}

/* ============ 下拉面板 ============ */
.combobox-dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  overflow-y: auto;
  background: var(--primary-bg, #0a1e3d);
  background-image: linear-gradient(135deg, var(--primary-bg, #0a1e3d) 0%, var(--secondary-bg, #0d2847) 100%);
  border: 1px solid var(--accent-cyan, #00d4ff);
  border-radius: 6px;
  box-shadow:
    0 0 0 1px rgba(0, 212, 255, 0.1),
    0 8px 32px rgba(0, 0, 0, 0.6),
    0 0 20px rgba(0, 212, 255, 0.15);
  z-index: 1000;
  padding: 4px;
  scrollbar-width: thin;
  scrollbar-color: var(--accent-cyan, #00d4ff) transparent;
  pointer-events: auto;
}

.combobox-dropdown--up {
  top: auto;
  bottom: calc(100% + 4px);
}

.combobox-dropdown::-webkit-scrollbar {
  width: 6px;
}
.combobox-dropdown::-webkit-scrollbar-track {
  background: transparent;
}
.combobox-dropdown::-webkit-scrollbar-thumb {
  background: rgba(0, 212, 255, 0.4);
  border-radius: 3px;
}
.combobox-dropdown::-webkit-scrollbar-thumb:hover {
  background: rgba(0, 212, 255, 0.7);
}

.combobox-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 32px;
  padding: 0 10px;
  border-radius: 4px;
  cursor: pointer;
  color: var(--text-primary, #ffffff);
  font-size: 13px;
  transition: background 0.15s ease, color 0.15s ease;
  user-select: none;
  pointer-events: auto;
}

.combobox-option-text {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.combobox.is-preserve-full-text:not(.is-contain-full-text) .combobox-input {
  height: auto;
  min-height: 36px;
  padding-top: 6px;
  padding-bottom: 6px;
  line-height: 1.35;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.combobox.is-preserve-full-text:not(.is-contain-full-text) .combobox-dropdown {
  min-width: 100%;
  width: max-content;
  max-width: min(520px, 92vw);
}

.combobox.is-contain-full-text .combobox-dropdown {
  width: 100%;
  max-width: 100%;
  overflow-x: auto;
}

.combobox.is-preserve-full-text.is-contain-full-text .combobox-input-display {
  display: flex;
  align-items: center;
  height: 36px;
  padding-top: 0;
  padding-bottom: 0;
  line-height: 36px;
  white-space: nowrap;
  overflow-x: auto;
  overflow-y: hidden;
  text-overflow: clip;
  overflow-wrap: normal;
  word-break: normal;
  scrollbar-width: thin;
  scrollbar-color: rgba(0, 212, 255, 0.45) transparent;
}

.combobox.is-preserve-full-text.is-contain-full-text .combobox-input-display::-webkit-scrollbar {
  height: 4px;
}

.combobox.is-preserve-full-text.is-contain-full-text .combobox-input-display::-webkit-scrollbar-thumb {
  background: rgba(0, 212, 255, 0.45);
  border-radius: 999px;
}

.combobox-input-display-text {
  display: inline-block;
  min-width: min-content;
  padding-right: 2px;
}

.combobox-input-display.is-placeholder .combobox-input-display-text {
  color: var(--text-muted, #6ba3d6);
  font-size: 12px;
}

.combobox.is-disabled .combobox-input-display {
  opacity: 0.5;
  cursor: not-allowed;
  background: rgba(13, 25, 41, 0.4);
}

.combobox.is-preserve-full-text.is-contain-full-text .combobox-input:not(.combobox-input-display) {
  height: 36px;
  padding-top: 0;
  padding-bottom: 0;
  line-height: 36px;
  white-space: nowrap;
  overflow-x: auto;
  overflow-y: hidden;
  text-overflow: clip;
  overflow-wrap: normal;
  word-break: normal;
}

.combobox.is-preserve-full-text:not(.is-contain-full-text) .combobox-option {
  align-items: flex-start;
  height: auto;
  min-height: 32px;
  padding-top: 6px;
  padding-bottom: 6px;
}

.combobox.is-preserve-full-text.is-contain-full-text .combobox-option {
  width: max-content;
  min-width: 100%;
  height: 32px;
  min-height: 32px;
  padding-top: 0;
  padding-bottom: 0;
  align-items: center;
}

.combobox.is-preserve-full-text:not(.is-contain-full-text) .combobox-option-text {
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  line-height: 1.35;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.combobox.is-preserve-full-text.is-contain-full-text .combobox-option-text {
  flex: 0 0 auto;
  white-space: nowrap;
  overflow: visible;
  text-overflow: clip;
}

.combobox-option.is-hover {
  background: rgba(0, 212, 255, 0.15);
  color: var(--accent-cyan, #00d4ff);
}

.combobox-option.is-active {
  background: rgba(0, 212, 255, 0.2);
  color: var(--accent-cyan, #00d4ff);
  font-weight: 500;
}

.combobox-option.is-active.is-hover {
  background: rgba(0, 212, 255, 0.3);
}

.combobox-option-check {
  color: var(--accent-cyan, #00d4ff);
  flex-shrink: 0;
  margin-left: 8px;
}

.combobox-empty {
  padding: 12px;
  text-align: center;
  color: var(--text-muted, #6ba3d6);
  font-size: 12px;
  font-style: italic;
}

.combobox-empty-title {
  display: block;
}

.combobox-empty-hint {
  display: block;
  margin-top: 6px;
  font-size: 11px;
  font-style: normal;
  line-height: 1.45;
  opacity: 0.85;
}

.combobox-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 88px;
  padding: 16px;
}

.combobox-spinner {
  width: 22px;
  height: 22px;
  border: 2px solid rgba(0, 212, 255, 0.18);
  border-top-color: rgba(0, 212, 255, 0.95);
  border-radius: 50%;
  animation: combobox-spin 0.75s linear infinite;
}

@keyframes combobox-spin {
  to {
    transform: rotate(360deg);
  }
}

/* ============ 下拉动画 ============ */
.combobox-dropdown-enter-active,
.combobox-dropdown-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.combobox-dropdown-enter-from,
.combobox-dropdown-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
