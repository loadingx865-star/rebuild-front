<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  bindDropdownAnchorListeners,
  measureDropdownAnchorPlacement,
  type DropdownPlacement,
} from '@/composables/useDropdownAnchorPlacement'

interface Props {
  modelValue: string
  options: string[]
  placeholder?: string
  disabled?: boolean
  inputId?: string
  showSelectAll?: boolean
  /**
   * 主输入框模糊查询：下拉内不再额外套搜索框/提示语。
   * 是否可输入由调用方决定（默认 false 走 button，只有点了键盘 icon 才置 true），
   * 组件自身不根据 searchable 等条件推断。
   */
  filterable?: boolean
  /** filterable 模式下隐藏下拉头部说明，仅保留全选/清空 */
  compactDropdown?: boolean
  optionsLoading?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  placeholder: '请选择',
  disabled: false,
  inputId: undefined,
  showSelectAll: false,
  filterable: false,
  compactDropdown: false,
  optionsLoading: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  change: [value: string]
  search: [query: string]
}>()

const isOpen = ref(false)
const controlEl = ref<HTMLElement | null>(null)
const inputEl = ref<HTMLInputElement | null>(null)
const filterText = ref('')
const dropdownPlacement = ref<DropdownPlacement>('down')
const dropdownMaxHeight = ref(240)
let unbindDropdownAnchorListeners: (() => void) | undefined

function syncDropdownPlacement() {
  if (!controlEl.value) return
  const metrics = measureDropdownAnchorPlacement(controlEl.value)
  dropdownPlacement.value = metrics.placement
  dropdownMaxHeight.value = metrics.maxHeight
}

const selectedValues = computed(() =>
  props.modelValue
    .split(',')
    .map((value) => value.trim())
    .filter((value, index, values) => value && values.indexOf(value) === index),
)

const visibleOptions = computed(() => {
  if (!props.filterable) return props.options
  const search = filterText.value.trim().toLowerCase()
  if (!search) return props.options
  return props.options.filter((option) => option.toLowerCase().includes(search))
})

const selectedLabel = computed(() => {
  if (selectedValues.value.length === 0) return props.placeholder
  return selectedValues.value.join('、')
})

const inputDisplayValue = computed(() => {
  if (props.filterable && (isOpen.value || filterText.value.trim())) return filterText.value
  if (selectedValues.value.length === 0) return ''
  return selectedLabel.value
})

const isAllSelected = computed(() =>
  visibleOptions.value.length > 0
  && visibleOptions.value.every((option) => selectedValues.value.includes(option)),
)

function selectAllOrToggle() {
  if (visibleOptions.value.length === 0) return
  // 全选/反选只作用于当前搜索结果，保留搜索范围外已勾选的项目。
  const nextValues = isAllSelected.value
    ? selectedValues.value.filter((value) => !visibleOptions.value.includes(value))
    : [...selectedValues.value, ...visibleOptions.value]
  updateSelection(nextValues)
  isOpen.value = true
}

function closeDropdown() {
  isOpen.value = false
  if (props.filterable) filterText.value = ''
}

function openDropdown() {
  if (props.disabled) return
  isOpen.value = true
  if (props.filterable) {
    filterText.value = ''
    // 只有点了 FilterPanel 的 keyboard icon（`:filterable` 置真）才会走到这里，
    // 此时是对已获得焦点的 input 再次聚焦（@focus 触发本函数），不会凭空唤起软键盘。
    // `filterable === false` 时渲染 button，inputEl 为 null，`?.` 已兜住，不会误聚焦。
    window.setTimeout(() => inputEl.value?.focus(), 0)
  }
  nextTick(() => syncDropdownPlacement())
}

function toggleDropdown() {
  if (props.disabled) return
  if (isOpen.value) closeDropdown()
  else openDropdown()
}

function handleFilterInput(event: Event) {
  const value = (event.target as HTMLInputElement).value
  filterText.value = value
  if (!isOpen.value) isOpen.value = true
  emit('search', value.trim())
}

function updateSelection(values: string[]) {
  const nextValue = values.filter((value, index, list) => value && list.indexOf(value) === index).join(',')
  emit('update:modelValue', nextValue)
  emit('change', nextValue)
}

function toggleOption(option: string) {
  const nextValues = selectedValues.value.includes(option)
    ? selectedValues.value.filter((value) => value !== option)
    : [...selectedValues.value, option]
  updateSelection(nextValues)
  isOpen.value = true
}

function clearSelection() {
  updateSelection([])
  isOpen.value = true
}

function handleKeydown(event: KeyboardEvent) {
  if (props.disabled) return
  if (event.key === 'Escape') {
    // 与 Combobox 同口径：下拉开着才消费 Escape 并阻止冒泡，
    // 否则事件会冒到 FilterPanel 挂在 document 上的 handler，把整个筛选面板一起关掉。
    if (isOpen.value) {
      event.preventDefault()
      event.stopPropagation()
      closeDropdown()
    }
    return
  }
  if (!props.filterable && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    toggleDropdown()
  }
}

function handleClickOutside(event: MouseEvent) {
  const target = event.target as Node
  if (controlEl.value?.contains(target)) return
  closeDropdown()
}

// `filterable` 由调用方传入（FilterPanel 的 keyboard icon → startFieldTyping）。
// 它由 false 翻为 true 时，DOM 会从 button.multi-combobox__control 换成含 input 的变体，
// 必须在 DOM 更新后主动把焦点交给 input，否则出现的输入框没有焦点，系统键盘不会弹出。
watch(() => props.filterable, (next) => {
  if (next) void nextTick(() => inputEl.value?.focus())
})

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
</script>

<template>
  <div
    ref="controlEl"
    class="multi-combobox"
    :class="{ 'is-open': isOpen, 'is-disabled': disabled, 'is-filterable': filterable }"
  >
    <button
      v-if="!filterable"
      :id="inputId"
      type="button"
      class="multi-combobox__control"
      :disabled="disabled"
      role="combobox"
      :aria-expanded="isOpen"
      aria-haspopup="listbox"
      :aria-label="selectedValues.length ? `已选：${selectedLabel}` : placeholder"
      @click="toggleDropdown"
      @keydown="handleKeydown"
    >
      <span class="multi-combobox__value" :class="{ 'is-placeholder': selectedValues.length === 0 }">
        {{ selectedLabel }}
      </span>
      <span v-if="selectedValues.length" class="multi-combobox__count">
        {{ selectedValues.length }}
      </span>
      <svg class="multi-combobox__caret" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
        <path fill="currentColor" d="M7 10l5 5 5-5z" />
      </svg>
    </button>

    <div v-else class="multi-combobox__control multi-combobox__control--input">
      <input
        :id="inputId"
        ref="inputEl"
        class="multi-combobox__input"
        type="text"
        :value="inputDisplayValue"
        :placeholder="placeholder"
        :disabled="disabled"
        role="combobox"
        :aria-expanded="isOpen"
        aria-haspopup="listbox"
        autocomplete="off"
        @focus="openDropdown"
        @input="handleFilterInput"
        @keydown="handleKeydown"
      />
      <span v-if="selectedValues.length" class="multi-combobox__count">
        {{ selectedValues.length }}
      </span>
      <button
        type="button"
        class="multi-combobox__caret-btn"
        :disabled="disabled"
        aria-label="展开线体选项"
        @mousedown.prevent="toggleDropdown"
      >
        <svg class="multi-combobox__caret" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
          <path fill="currentColor" d="M7 10l5 5 5-5z" />
        </svg>
      </button>
    </div>

    <Transition name="combobox-dropdown">
      <div
        v-if="isOpen && !disabled"
        class="multi-combobox__dropdown"
        :class="{ 'multi-combobox__dropdown--up': dropdownPlacement === 'up' }"
        :style="{ maxHeight: `${dropdownMaxHeight}px` }"
        role="listbox"
        aria-multiselectable="true"
      >
        <div
          v-if="optionsLoading"
          class="multi-combobox__loading"
          aria-busy="true"
        >
          <span class="multi-combobox__spinner" aria-hidden="true" />
        </div>
        <template v-else>
        <div
          v-if="(showSelectAll || selectedValues.length) && (!compactDropdown || showSelectAll || selectedValues.length)"
          class="multi-combobox__header"
          :class="{ 'multi-combobox__header--compact': compactDropdown }"
        >
          <span v-if="!compactDropdown">可多选状态</span>
          <div v-if="showSelectAll || selectedValues.length" class="multi-combobox__actions">
            <button
              v-if="showSelectAll"
              type="button"
              @click.prevent.stop="selectAllOrToggle"
            >
              全选
            </button>
            <button
              v-if="selectedValues.length"
              type="button"
              @click.prevent.stop="clearSelection"
            >
              清空
            </button>
          </div>
        </div>
        <button
          v-for="option in visibleOptions"
          :key="option"
          type="button"
          class="multi-combobox__option"
          :class="{ 'is-selected': selectedValues.includes(option) }"
          role="option"
          :aria-selected="selectedValues.includes(option)"
          @click.prevent.stop="toggleOption(option)"
        >
          <span class="multi-combobox__checkbox" aria-hidden="true">
            <svg v-if="selectedValues.includes(option)" viewBox="0 0 24 24" width="14" height="14">
              <path fill="currentColor" d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
            </svg>
          </span>
          <span>{{ option }}</span>
        </button>
        </template>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.multi-combobox {
  position: relative;
  display: flex;
  width: 100%;
}

.multi-combobox__control {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  height: 36px;
  gap: 7px;
  padding: 0 30px 0 10px;
  border: 1px solid var(--border-color, rgba(0, 212, 255, 0.25));
  border-radius: 6px;
  background: var(--card-bg, rgba(10, 30, 61, 0.35));
  color: var(--text-primary, #ffffff);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.2s, box-shadow 0.2s, background 0.2s;
}

.multi-combobox__control--input {
  padding: 0 28px 0 0;
  cursor: text;
}

.multi-combobox__control:hover:not(:disabled) {
  border-color: var(--border-hover, rgba(0, 212, 255, 0.5));
}

.multi-combobox.is-open .multi-combobox__control {
  border-color: var(--accent-cyan, #00d4ff);
  box-shadow: 0 0 0 2px rgba(0, 212, 255, 0.18);
  background: var(--card-bg-solid, rgba(10, 30, 61, 0.5));
}

.multi-combobox.is-disabled .multi-combobox__control {
  opacity: 0.5;
  cursor: not-allowed;
}

.multi-combobox__input {
  width: 100%;
  min-width: 0;
  height: 100%;
  padding: 0 0 0 10px;
  border: 0;
  background: transparent;
  color: var(--text-primary, #ffffff);
  font: inherit;
  font-size: 13px;
  outline: none;
}

.multi-combobox__input::placeholder {
  color: var(--text-muted, #6ba3d6);
  font-size: 12px;
}

.multi-combobox__value {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.multi-combobox__value.is-placeholder {
  color: var(--text-muted, #6ba3d6);
  font-size: 12px;
}

.multi-combobox__count {
  display: inline-grid;
  min-width: 18px;
  height: 18px;
  flex: 0 0 auto;
  place-items: center;
  padding: 0 4px;
  margin-right: 4px;
  border-radius: 9px;
  background: rgba(0, 212, 255, 0.16);
  color: var(--accent-cyan, #00d4ff);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.multi-combobox__control--input .multi-combobox__count {
  position: absolute;
  right: 28px;
  top: 50%;
  transform: translateY(-50%);
  margin-right: 0;
}

.multi-combobox__caret,
.multi-combobox__caret-btn {
  position: absolute;
  right: 8px;
  top: 50%;
  color: var(--text-muted, #6ba3d6);
  transform: translateY(-50%);
}

.multi-combobox__caret-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
}

.multi-combobox.is-open .multi-combobox__caret {
  color: var(--accent-cyan, #00d4ff);
  transform: translateY(-50%) rotate(180deg);
}

.multi-combobox__dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 1000;
  overflow: auto;
  padding: 4px;
  border: 1px solid var(--accent-cyan, #00d4ff);
  border-radius: 6px;
  background: linear-gradient(135deg, var(--primary-bg, #0a1e3d) 0%, var(--secondary-bg, #0d2847) 100%);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.6), 0 0 20px rgba(0, 212, 255, 0.15);
  /* The native scrollbar belongs to this element, not its option buttons.
     Keep the container hit-testable so its thumb can be clicked and dragged. */
  pointer-events: auto;
}

.multi-combobox__dropdown--up {
  top: auto;
  bottom: calc(100% + 4px);
}

.multi-combobox__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 28px;
  padding: 0 8px;
  color: var(--text-muted, #6ba3d6);
  font-size: 11px;
  pointer-events: auto;
}

.multi-combobox__header--compact {
  justify-content: flex-end;
}

.multi-combobox__header button {
  border: 0;
  background: transparent;
  color: var(--accent-cyan, #00d4ff);
  font: inherit;
  cursor: pointer;
}

.multi-combobox__actions {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

.multi-combobox__option {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 34px;
  gap: 8px;
  padding: 0 8px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-primary, #ffffff);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  pointer-events: auto;
}

.multi-combobox__option:hover,
.multi-combobox__option.is-selected {
  background: rgba(0, 212, 255, 0.16);
  color: var(--accent-cyan, #00d4ff);
}

.multi-combobox__checkbox {
  display: inline-grid;
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
  place-items: center;
  border: 1px solid currentColor;
  border-radius: 3px;
}

.multi-combobox__checkbox svg {
  width: 13px;
  height: 13px;
}

.multi-combobox__loading {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 88px;
  padding: 16px;
}

.multi-combobox__spinner {
  width: 22px;
  height: 22px;
  border: 2px solid rgba(0, 212, 255, 0.18);
  border-top-color: rgba(0, 212, 255, 0.95);
  border-radius: 50%;
  animation: multi-combobox-spin 0.75s linear infinite;
}

@keyframes multi-combobox-spin {
  to {
    transform: rotate(360deg);
  }
}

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
