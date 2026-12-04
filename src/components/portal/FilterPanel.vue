<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { IconLayoutDashboard } from '@tabler/icons-vue'
import Combobox from '@/components/common/Combobox.vue'
import DateField from '@/components/common/DateField.vue'
import MultiCombobox from '@/components/common/MultiCombobox.vue'
import { applyPlainPlaceholder, comboboxAllowsFreeInput, hasClearableFilterPanelValues, isCascadeParentBlocking, isFilterFieldClearable, isFilterPanelConfirmDisabled, needsOnDemandKeyboard, usesNonTypableCandidateDisplay } from './filterPanelBehavior'
import { copyRecord } from '@/utils/plainRecord'

/**
 * 看板查询字段定义
 * 与 Portal 中 dashboardCodeToFields 保持一致
 * fieldType 控制筛选面板中的实际控件类型：
 *   - text     纯文本输入
 *   - number   数字输入
 *   - date     专业日期选择器
 *   - select   下拉单选（受控）
 *   - combobox 下拉+手动输入（推荐） - 使用自定义 Combobox 组件, 修复二次点击 bug
 *   - checkbox 勾选开关（值以 `'true'` / `''` 存储，与 filterValues 的字符串契约一致）
 */
interface DashboardField {
  key: string
  label: string
  defaultSelected?: boolean
  required?: boolean
  fieldType?: 'text' | 'number' | 'date' | 'select' | 'combobox' | 'checkbox'
  defaultValue?: string
  options?: string[]
  optionsLoading?: boolean
  multiple?: boolean
  showSelectAll?: boolean
  searchable?: boolean
  compactDropdown?: boolean
  placeholder?: string
  readonly?: boolean
  allowInput?: boolean
  dependsOn?: string
  /** 显式声明「父级必须有值」；父级为空即禁用本字段（见 isCascadeParentBlocking）。 */
  requireParentValue?: boolean
  /**
   * 占位提示恒为「请选择{label}」，忽略 `placeholder`，也不随级联/禁用/搜索态变化
   * （见 `filterPanelBehavior.applyPlainPlaceholder`；设备保养/人员资质/零缺陷看板口径）。
   */
  plainPlaceholder?: boolean
}

interface Dashboard {
  code?: string
  name: string
  path: string
  desc: string
  category?: string
  fields?: DashboardField[]
}

interface Props {
  show: boolean
  dashboard: Dashboard | null
  /** 当前已选字段（FilterPanel 内不再提供切换控件，但保留入参以兼容历史数据流） */
  selectedFields: Set<string>
  /** 字段值映射（key → 实际输入值） */
  filterValues: Record<string, string>
  filterOptionsLoading?: boolean
  filterOptionsError?: string | null
  smtDataHint?: string | null
  filterDataHint?: string | null
  extraConfirmDisabled?: boolean
  /** 挂载在看板预览/全屏容器内时启用更高层级，避免被看板内容遮挡。 */
  overlayHost?: boolean
  /** 入口页和独立看板编辑器使用居中弹窗，而不是左侧抽屉。 */
  modal?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  overlayHost: false,
  modal: false,
})

const emit = defineEmits<{
  close: []
  confirm: [fields: Set<string>, values: Record<string, string>]
  clear: []
  toggleField: [key: string]
  updateFieldValue: [key: string, value: string]
  fieldSearch: [key: string, query: string]
  retryFilterOptions: []
}>()

const hasSelectedFields = computed(() => props.selectedFields.size > 0)
/** 字段显示顺序：按配置中的顺序渲染 */
const orderedFields = computed(() => props.dashboard?.fields || [])
/** 线体通用 / HMI / WIP 看板 select 字段沿用 Combobox 外观。 */
const SMT_LINE_FILTER_DASHBOARD_CODES = new Set([
  'smt_production_achievement',
  'line_body',
  'line_body_wip',
  'hmi_line_dashboard',
])

const isSmtLineFilterDashboard = computed(() =>
  Boolean(props.dashboard?.code && SMT_LINE_FILTER_DASHBOARD_CODES.has(props.dashboard.code)),
)
/** @deprecated 保留命名以兼容模板内 select→Combobox 分支；与 isSmtLineFilterDashboard 等价。 */
const isSmtDashboard = isSmtLineFilterDashboard
const showFilterOptionsLoading = computed(() => Boolean(props.filterOptionsLoading))
const showFilterOptionsError = computed(() => Boolean(props.filterOptionsError))

const hasMissingRequiredFields = computed(() =>
  orderedFields.value.some((field) => {
    if (!field.required) return false
    return !props.selectedFields.has(field.key) || !getCurrentFieldValue(field.key).trim()
  }),
)

const isConfirmDisabled = computed(() =>
  isFilterPanelConfirmDisabled({
    hasSelectedFields: hasSelectedFields.value,
    hasMissingRequiredFields: hasMissingRequiredFields.value,
    filterOptionsLoading: props.filterOptionsLoading,
    showFilterOptionsError: showFilterOptionsError.value,
    extraConfirmDisabled: props.extraConfirmDisabled,
  }),
)

const canClearFilters = computed(() =>
  hasClearableFilterPanelValues(orderedFields.value, props.filterValues),
)

/** 字段 ID 前缀（防止 id 冲突） */
const fieldIdPrefix = 'filter-field-'

/**
 * 该字段最终是否由 `Combobox` 渲染。
 * 必须与下方模板里的分支顺序同源（`combobox` → `select`+多选 → SMT 线体族 `select` → 原生 `select`
 * → `checkbox` → `number` → `date` → `text`）。模板改了分支、这里没跟着改，就会出现
 * 「谓词说走展示层、实际渲染成原生控件」的错位。
 */
function rendersAsCombobox(field: DashboardField): boolean {
  if (field.fieldType === 'combobox') return true
  // 只读字段（如零缺陷/人员资质的「制程段」`processSectionDisplay`）没有候选列表，
  // 但渲染成 `<input readonly>` 时安卓电视点它仍可能弹键盘；复用 Combobox 的展示层盒子
  //（`div.combobox-input-display` + `.combobox-input-display-text`）即可，无需另写一套 CSS。
  if (field.readonly === true) return true
  return field.fieldType === 'select' && field.multiple !== true && isSmtLineFilterDashboard.value
}

/**
 * 该字段是否走「不可输入」的展示层（`div[role=combobox]` + 下拉），从而在安卓智能电视上
 * 不拉起系统软键盘。判据本身在 `filterPanelBehavior.usesNonTypableCandidateDisplay`。
 * 判据按**控件种类**而非逐看板白名单：逐看板列举必然漏掉大量候选型筛选框，漏掉的仍会弹键盘。
 */
function usesNonTypableDisplay(field: DashboardField): boolean {
  return usesNonTypableCandidateDisplay({ rendersAsCombobox: rendersAsCombobox(field) }) && !isFieldTyping(field.key)
}

/**
 * 「按需唤起键盘」的当前输入字段。
 *
 * **所有**筛选项默认都不产生文本输入焦点（安卓电视不弹软键盘），只有真的需要打字的字段
 *（`number` / `date` / `searchable`，见 `needsOnDemandKeyboard`）在右侧多一个键盘 icon；
 * 点了才切回真实输入态并 `focus()`，此时才**主动**唤起系统键盘。
 * 同一时刻只允许一个字段处于输入态，否则电视上键盘会跟着上一个字段乱弹。
 */
const typingFieldKey = ref<string | null>(null)

function isFieldTyping(key: string): boolean {
  return typingFieldKey.value === key
}

function startFieldTyping(key: string, mode: 'focus' | 'picker' = 'focus'): void {
  typingFieldKey.value = key
  void nextTick(() => {
    const node = document.getElementById(getFieldInputId(key)) as HTMLInputElement | null
    if (!node) return
    // 顺序很重要：**必须先 focus**。showPicker() 不抛错也不保证移交焦点，
    // 先调它会出现「输入框出来了、焦点仍在按钮上、系统键盘不弹」。
    node.focus()
    // 日期再补一次原生选择器（不用键盘就能选）；不支持或抛错都无所谓，focus 已经兜住了。
    if (mode === 'picker' && typeof node.showPicker === 'function') {
      try {
        node.showPicker()
      } catch {
        /* 非用户手势下调 showPicker 会抛：忽略，focus 已经完成 */
      }
    }
  })
}

function stopFieldTyping(): void {
  typingFieldKey.value = null
}

/** 按需输入字段选完值后回到展示层，避免在面板里留下一个可编辑 input。 */
function handleOnDemandValueChange(key: string, value: string): void {
  handleFieldValueChange(key, value)
  stopFieldTyping()
}

// 面板开关 / 换看板时丢弃输入态，避免键盘跟着上一个字段。
watch([() => props.show, () => props.dashboard?.code], () => {
  typingFieldKey.value = null
})

function getFieldInputId(key: string) {
  return `${fieldIdPrefix}${key}`
}

function getCurrentFieldValue(key: string): string {
  return props.filterValues[key] ?? ''
}

/** 勾选型字段的当前状态（`'true'` 为选中，其余为未选）。 */
function isFieldChecked(key: string): boolean {
  return getCurrentFieldValue(key) === 'true'
}

function isFieldDisabled(field: DashboardField): boolean {
  if (!props.selectedFields.has(field.key)) {
    return true
  }

  if (field.dependsOn && isCascadeParentBlocking(cascadeBlockingInput(field))) {
    return true
  }

  return false
}

/** 阻塞判定的唯一入参构造：禁用与 placeholder 必须同源，否则会出现「禁用但提示可填」。 */
function cascadeBlockingInput(field: DashboardField) {
  const parent = props.dashboard?.fields?.find((item) => item.key === field.dependsOn)
  return {
    parentValue: field.dependsOn ? getCurrentFieldValue(field.dependsOn) : '',
    parentRequired: parent?.required,
    parentOptions: parent?.options,
    requireParentValue: field.requireParentValue === true,
  }
}

/**
 * 级联链上游字段的 label（从根到直接父级），用于「无匹配」时告诉用户该核对哪几项。
 * 带环保护：字段配置若被写成环，也不能让面板死循环。
 */
function collectCascadeChain(field: DashboardField): string[] {
  const labels: string[] = []
  const visited = new Set<string>()
  let current = field.dependsOn
  while (current && !visited.has(current)) {
    visited.add(current)
    const parent = props.dashboard?.fields?.find((item) => item.key === current)
    if (!parent) break
    labels.unshift(parent.label)
    current = parent.dependsOn
  }
  return labels
}

/**
 * 可搜索下拉「无匹配选项」时的补充提示。
 *
 * 线体这类字段的候选是**按上游组织条件裁剪**的（实测：惠州-制造-制造一部【二期2&3楼】/
 * 制造一部 / 三期二楼组装车间 → 只有 13 条线体），敲一个不在该范围内的线体编码只会得到
 * 「无匹配选项」而看不出原因。这里把上游链一并提示出来，避免现场误判为「功能坏了」。
 */
function getFieldEmptyHint(field: DashboardField): string | undefined {
  if (field.searchable !== true) return undefined
  const chain = collectCascadeChain(field)
  if (chain.length === 0) return undefined
  return `候选按上游条件裁剪，可核对：${chain.join(' → ')}`
}

function getFieldPlaceholder(field: DashboardField): string {
  // 「纯提示」看板（设备保养/人员资质/零缺陷）：无条件「请选择{label}」，且必须**先于**级联分支，
  // 否则父级未选时又会回退成「请先选择X」（用户 0927 报案：提示在什么情况下都要是 请选择XXX）。
  return applyPlainPlaceholder(field, resolveDynamicFieldPlaceholder(field))
}

function resolveDynamicFieldPlaceholder(field: DashboardField): string {
  if (field.fieldType === 'date') {
    return field.placeholder || '请选择日期'
  }

  if (field.dependsOn && isCascadeParentBlocking(cascadeBlockingInput(field))) {
    const parentField = props.dashboard?.fields?.find((item) => item.key === field.dependsOn)
    return `请先选择${parentField?.label || '上级条件'}`
  }

  if (field.searchable && field.allowInput === false) {
    // searchable 只改变下拉候选过滤能力，未配置 placeholder 时沿用原来的展示文案。
    return field.placeholder || `请选择${field.label}`
  }

  // 只有**真的需要打字**的候选型字段（number / date / searchable）才保留「请输入 / 请选择」
  // 类文案 —— 它们右侧有键盘 icon 可唤起；其余候选型字段在展示层上根本写不进字，一律「请选择{label}」。
  // ⚠️ 这里只看**字段本身**，不看当前是否处于输入态，否则打字瞬间提示会跳变。
  if (field.allowInput === false || (rendersAsCombobox(field) && !needsOnDemandKeyboard(field))) {
    return field.placeholder || `请选择${field.label}`
  }

  return field.placeholder || `请输入或选择${field.label}`
}

function handleFieldValueChange(key: string, value: string) {
  emit('updateFieldValue', key, value)
}

function isFieldClearable(field: DashboardField): boolean {
  return isFilterFieldClearable({
    disabled: isFieldDisabled(field),
    readonly: field.readonly,
    value: getCurrentFieldValue(field.key),
  })
}

function handleClearField(key: string): void {
  handleFieldValueChange(key, '')
}

function handleSelectChange(key: string, event: Event) {
  const select = event.target as HTMLSelectElement
  const value = select.multiple
    ? Array.from(select.selectedOptions).map((option) => option.value).join(',')
    : select.value
  handleFieldValueChange(key, value)
}

function listMissingRequiredFieldLabels(): string[] {
  return orderedFields.value
    .filter((field) => {
      if (!field.required) return false
      return !props.selectedFields.has(field.key) || !getCurrentFieldValue(field.key).trim()
    })
    .map((field) => field.label)
}

function handleConfirm() {
  if (isConfirmDisabled.value) {
    const missing = listMissingRequiredFieldLabels()
    if (missing.length > 0) {
      alert('请先完成必填查询条件：' + missing.join('、'))
      return
    }
    if (props.filterOptionsLoading) {
      alert('筛选选项仍在加载中，请稍候再确认。')
      return
    }
    if (showFilterOptionsError.value) {
      alert(props.filterOptionsError || '筛选选项加载失败，请重试或调整筛选条件。')
      return
    }
    if (props.extraConfirmDisabled) {
      alert('关联数据仍在加载中，请稍候再确认。')
      return
    }
    return
  }
  // 同 filterPanelBehavior：props.filterValues 是响应式对象，一律走显式自有键拷贝。
  emit('confirm', props.selectedFields, copyRecord(props.filterValues))
}

const panelRef = ref<HTMLElement | null>(null)

function onDocumentPointerDown(event: PointerEvent) {
  if (!props.show) return
  const target = event.target
  if (!(target instanceof Node)) return
  if (panelRef.value?.contains(target)) return
  emit('close')
}

function onDocumentKeyDown(event: KeyboardEvent) {
  if (!props.show || event.key !== 'Escape') return
  event.preventDefault()
  emit('close')
}

watch(() => props.show, (open) => {
  if (typeof document === 'undefined') return
  if (open) {
    document.addEventListener('pointerdown', onDocumentPointerDown, true)
    document.addEventListener('keydown', onDocumentKeyDown)
    if (props.modal) void nextTick(() => panelRef.value?.querySelector<HTMLElement>('.panel-close')?.focus())
    return
  }
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  document.removeEventListener('keydown', onDocumentKeyDown)
})

onUnmounted(() => {
  if (typeof document === 'undefined') return
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  document.removeEventListener('keydown', onDocumentKeyDown)
})
</script>

<template>
  <Transition name="panel-slide">
    <div
      v-if="show"
      class="filter-panel-shell"
      :class="{ 'filter-panel-shell--overlay-host': overlayHost, 'filter-panel-shell--modal': modal }"
    >
      <div
        ref="panelRef"
        class="filter-panel"
        :role="modal ? 'dialog' : undefined"
        :aria-modal="modal ? 'true' : undefined"
        :aria-label="modal ? `${dashboard?.name || '看板'}筛选条件` : undefined"
        @click.stop
      >
      <div class="panel-header">
        <div class="panel-heading">
          <span v-if="modal" class="panel-heading-icon" aria-hidden="true"><IconLayoutDashboard :size="20" /></span>
          <p v-if="dashboard" class="panel-dashboard-name">{{ dashboard.name }}</p>
          <div v-if="showFilterOptionsLoading" class="panel-header-status" role="status">
            <span class="route-meta-spinner" aria-hidden="true" />
            <p class="panel-loading-text">{{ filterDataHint || '正在加载筛选选项…' }}</p>
          </div>
          <div v-else-if="showFilterOptionsError" class="panel-header-status is-error" role="alert">
            <p class="panel-loading-text">{{ filterOptionsError }}</p>
            <button type="button" class="route-meta-retry" @click="$emit('retryFilterOptions')">重试</button>
          </div>
          <div v-else-if="filterDataHint" class="panel-header-status is-hint" role="status">
            <p class="panel-loading-text">{{ filterDataHint }}</p>
          </div>
        </div>
        <button class="panel-close" aria-label="关闭筛选面板" @click="$emit('close')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div class="panel-content">
        <div class="panel-section">
          <div class="scope-form">
            <div
              v-for="field in orderedFields"
              :key="field.key"
              class="scope-row"
              :class="{ 'is-disabled': isFieldDisabled(field) }"
            >
              <label class="scope-label" :for="getFieldInputId(field.key)">
                {{ field.label }}
                <span v-if="field.required" class="scope-required">*</span>
              </label>

              <div class="field-input-wrap">
                <div class="field-input-main">
                  <template v-if="rendersAsCombobox(field)">
                    <Combobox
                      :input-id="getFieldInputId(field.key)"
                      :model-value="getCurrentFieldValue(field.key)"
                      :options="field.options || []"
                      :options-loading="field.optionsLoading === true"
                      :placeholder="getFieldPlaceholder(field)"
                      :empty-hint="getFieldEmptyHint(field)"
                      :disabled="isFieldDisabled(field)"
                      :allow-input="comboboxAllowsFreeInput(field.allowInput)"
                      :searchable="field.searchable === true"
                      :preserve-full-text="usesNonTypableDisplay(field)"
                      :contain-full-text="usesNonTypableDisplay(field)"
                      @update:model-value="handleOnDemandValueChange(field.key, $event)"
                    />
                  </template>

                  <!-- 状态多选：与其它下拉字段共用同一尺寸和交互层级，但保留多选能力。 -->
                  <template v-else-if="field.fieldType === 'select' && field.multiple">
                    <MultiCombobox
                      :input-id="getFieldInputId(field.key)"
                      :model-value="getCurrentFieldValue(field.key)"
                      :options="field.options || []"
                      :options-loading="field.optionsLoading === true"
                      :placeholder="getFieldPlaceholder(field)"
                      :disabled="isFieldDisabled(field)"
                      :show-select-all="field.showSelectAll === true"
                      :filterable="field.searchable === true && isFieldTyping(field.key)"
                      :compact-dropdown="field.compactDropdown === true"
                      @update:model-value="handleFieldValueChange(field.key, $event)"
                      @search="(query) => emit('fieldSearch', field.key, query)"
                    />
                  </template>

                  <!-- SMT 线体看板的单选条件沿用制程段/线体的 Combobox 外观，避免新增开关回退为原生 select。 -->
                  <template v-else-if="field.fieldType === 'select' && isSmtDashboard">
                    <Combobox
                      :input-id="getFieldInputId(field.key)"
                      :model-value="getCurrentFieldValue(field.key)"
                      :options="field.options || []"
                      :placeholder="getFieldPlaceholder(field)"
                      :disabled="isFieldDisabled(field)"
                      :allow-input="false"
                      :preserve-full-text="usesNonTypableDisplay(field)"
                      :contain-full-text="usesNonTypableDisplay(field)"
                      @update:model-value="handleOnDemandValueChange(field.key, $event)"
                    />
                  </template>

                  <!-- 受控下拉 -->
                  <template v-else-if="field.fieldType === 'select'">
                    <select
                      :id="getFieldInputId(field.key)"
                      :value="getCurrentFieldValue(field.key)"
                      class="scope-input"
                      :disabled="isFieldDisabled(field)"
                      @change="handleSelectChange(field.key, $event)"
                    >
                      <option value="">{{ getFieldPlaceholder(field) }}</option>
                      <option v-for="opt in field.options || []" :key="opt" :value="opt">
                        {{ opt }}
                      </option>
                    </select>
                  </template>

                  <!-- 勾选开关（#13 维修专属样式）：勾选后仅切换展示 Profile，不改快照数据范围。 -->
                  <template v-else-if="field.fieldType === 'checkbox'">
                    <label class="scope-checkbox" :for="getFieldInputId(field.key)">
                      <input
                        :id="getFieldInputId(field.key)"
                        type="checkbox"
                        :checked="isFieldChecked(field.key)"
                        :disabled="isFieldDisabled(field)"
                        @change="
                          handleFieldValueChange(
                            field.key,
                            ($event.target as HTMLInputElement).checked ? 'true' : '',
                          )
                        "
                      />
                      <span>{{ field.placeholder || '启用' }}</span>
                    </label>
                  </template>

                  <!-- 数字输入：默认只读展示（不产生文本焦点），点右侧键盘 icon 才切出输入框 -->
                  <template v-else-if="field.fieldType === 'number'">
                    <input
                      v-if="isFieldTyping(field.key)"
                      :id="getFieldInputId(field.key)"
                      :value="getCurrentFieldValue(field.key)"
                      class="scope-input"
                      type="number"
                      inputmode="numeric"
                      :placeholder="getFieldPlaceholder(field)"
                      :disabled="isFieldDisabled(field)"
                      :readonly="!!field.readonly"
                      @input="handleFieldValueChange(field.key, ($event.target as HTMLInputElement).value)"
                      @blur="stopFieldTyping()"
                    />
                    <div
                      v-else
                      :id="getFieldInputId(field.key)"
                      class="scope-input scope-input--display"
                      :class="{ 'is-placeholder': !getCurrentFieldValue(field.key) }"
                      :title="getCurrentFieldValue(field.key) || undefined"
                    >
                      <span class="combobox-input-display-text">{{ getCurrentFieldValue(field.key) || getFieldPlaceholder(field) }}</span>
                    </div>
                  </template>

                  <!-- 专业日期选择器：默认只读展示；点键盘 icon 优先弹原生选择器（无需键盘） -->
                  <template v-else-if="field.fieldType === 'date'">
                    <DateField
                      v-if="isFieldTyping(field.key)"
                      :input-id="getFieldInputId(field.key)"
                      :model-value="getCurrentFieldValue(field.key)"
                      :placeholder="getFieldPlaceholder(field)"
                      :disabled="isFieldDisabled(field)"
                      @update:model-value="handleOnDemandValueChange(field.key, $event)"
                    />
                    <div
                      v-else
                      :id="getFieldInputId(field.key)"
                      class="scope-input scope-input--display"
                      :class="{ 'is-placeholder': !getCurrentFieldValue(field.key) }"
                      :title="getCurrentFieldValue(field.key) || undefined"
                    >
                      <span class="combobox-input-display-text">{{ getCurrentFieldValue(field.key) || getFieldPlaceholder(field) }}</span>
                    </div>
                  </template>

                  <!-- 文本输入（fallback） -->
                  <template v-else>
                    <input
                      :id="getFieldInputId(field.key)"
                      :value="getCurrentFieldValue(field.key)"
                      class="scope-input"
                      type="text"
                      :placeholder="getFieldPlaceholder(field)"
                      :disabled="isFieldDisabled(field)"
                      :readonly="!!field.readonly"
                      @input="handleFieldValueChange(field.key, ($event.target as HTMLInputElement).value)"
                    />
                  </template>
                </div>

                <!--
                  固定槽位：清空按钮 / 键盘 icon 只在需要时出现，但**位置永远占着**（宽度写死）。
                  否则同排字段有无按钮会造成控件框宽不等，一选中冒出「清空」按钮时框还会跳版。
                -->
                <span class="scope-field-slot scope-field-slot--keyboard">
                  <button
                    v-if="needsOnDemandKeyboard(field)"
                    type="button"
                    class="scope-keyboard-trigger"
                  :disabled="isFieldDisabled(field)"
                  :aria-label="`唤起键盘输入${field.label}`"
                  :title="`唤起键盘输入${field.label}`"
                  @click="startFieldTyping(field.key, field.fieldType === 'date' ? 'picker' : 'focus')"
                >
                  <svg
                    viewBox="0 0 24 24"
                    width="16"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    aria-hidden="true"
                  >
                    <rect x="2.5" y="6" width="19" height="12" rx="2" />
                      <path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6 13.5h.01M9.5 13.5h.01M13 13.5h5.5" />
                    </svg>
                  </button>
                </span>

                <span class="scope-field-slot scope-field-slot--clear">
                  <button
                    v-if="isFieldClearable(field)"
                    type="button"
                    class="field-clear-btn"
                    :aria-label="`清空${field.label}`"
                    @click="handleClearField(field.key)"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  </button>
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="panel-footer">
        <button
          type="button"
          class="btn btn-ghost panel-clear-btn"
          :disabled="!canClearFilters || filterOptionsLoading"
          @click="$emit('clear')"
        >
          清空
        </button>
        <button class="btn btn-ghost" @click="$emit('close')">取消</button>
        <button
          class="btn btn-primary"
          :disabled="isConfirmDisabled"
          @click="handleConfirm"
        >
          确认
        </button>
      </div>
      </div>
      <button
        type="button"
        class="filter-panel-backdrop"
        aria-label="关闭筛选面板"
        tabindex="-1"
        @click="$emit('close')"
      />
    </div>
  </Transition>
</template>

<style scoped>
.filter-panel-shell {
  position: absolute;
  inset: 0;
  z-index: 50;
  display: flex;
  flex-direction: row;
  align-items: stretch;
  min-width: 0;
  min-height: 0;
}

.filter-panel-shell--overlay-host {
  z-index: 120;
}

.filter-panel-backdrop {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: none;
  background: rgba(2, 12, 28, 0.38);
  cursor: default;
}

.filter-panel {
  position: relative;
  /*
   * R61（2026-09-28，「中控看板-HMI」第 4 条「账套名称显示不全」）：280 → 320px。
   *
   * 量测口径（改前）：面板 280px − `.panel-content` 的 `padding: 16px 20px` → 输入框 240px，
   * 再扣 `.scope-input` 自身 `padding: 0 10px` → 文本可用 ≈ 220px（还要给原生 `<select>`
   * 的下拉箭头让位）。客户表 12 条统称里最长的是 `惠州-制造-制造一部【二期2&3楼】`
   * （18 个字形，`src/api/accountSetCatalog.ts`），13px 下约 217px → **越界**；而原生 `<select>`
   * 不画省略号、只硬裁，现场看到的就是「账套名称显示不全」。
   * 加宽到 320px 后文本可用 ≈ 260px，留 ~40px 余量。
   *
   * 影响面：筛选面板是**全部看板共用**的 Portal 组件，故所有看板的筛选面板一起变宽。
   * 本文件**不在**已过审闭包内（144 文件），因此不违反「不影响已过审看板」约束。
   * ⚠️ 另一处 280px 是 `Portal.vue` 的 `.portal-sidebar`（左侧目录栏），与筛选面板无关，**不要一起改**。
   */
  flex: 0 0 320px;
  width: 320px;
  height: 100%;
  background: var(--secondary-bg, #0d1929);
  border-right: 1px solid var(--border-color, rgba(64, 158, 255, 0.2));
  display: flex;
  flex-direction: column;
  box-shadow: 8px 0 24px rgba(2, 12, 28, 0.45);
}

.filter-panel-shell--overlay-host .filter-panel {
  box-shadow: 8px 0 24px rgba(2, 12, 28, 0.45);
}

.filter-panel-shell--modal {
  position: fixed;
  inset: 0;
  /* Keep the dialog and backdrop above the shared header (z-index: 300). */
  z-index: 1000;
  align-items: center;
  justify-content: center;
  padding: 16px;
  box-sizing: border-box;
}

.filter-panel-shell--modal .filter-panel {
  z-index: 1;
  --secondary-bg: #131c31;
  --primary-bg: #0a101f;
  --card-bg: #0a101f;
  --text-primary: #e2e8f0;
  --text-secondary: #94a3b8;
  --text-muted: #64748b;
  --border-color: #1e293b;
  --accent-cyan: #00f0ff;
  /*
   * 两列布局下要给「清空 / 键盘 icon」的固定槽位留出 60px（28 + 4 + 24 + 4）。
   * 800px 时每格控件 ≈ 302px、文本区 ≈ 262px；不加宽则最长账套统称
   *（「惠州-制造-制造一部【二期2&3楼】」18 字形 13px ≈ 217px）容易被裁掉。
   */
  flex: 0 1 800px;
  width: min(800px, 100%);
  height: auto;
  /* Keep every dashboard filter modal at the three-row baseline used by
   * 线体人员出勤看板, so short forms do not visibly jump between heights. */
  min-height: 420px;
  max-height: calc(100vh - 80px);
  max-height: calc(100dvh - 80px);
  border: 1px solid #1e293b;
  border-radius: 8px;
  overflow: hidden;
  box-shadow: 0 24px 64px rgba(0, 0, 0, .55);
}

.filter-panel-shell--modal .filter-panel-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(4, 12, 20, .72);
}

.filter-panel-shell--modal .panel-content { min-height: 0; padding: 24px 28px; }
.filter-panel-shell--modal .panel-header { padding: 20px 28px; background: transparent; flex-shrink: 0; }
.filter-panel-shell--modal .panel-heading { gap: 12px; }
.panel-heading-icon { display: grid; place-items: center; flex: 0 0 36px; width: 36px; height: 36px; border-radius: 6px; color: #00f0ff; background: rgba(0, 240, 255, .1); }
.filter-panel-shell--modal .panel-dashboard-name { font-size: 16px; font-weight: 500; white-space: normal; overflow-wrap: anywhere; color: #e2e8f0; }
.filter-panel-shell--modal .scope-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 20px; }
.filter-panel-shell--modal .scope-row { min-width: 0; }
.filter-panel-shell--modal .scope-label { color: #e2e8f0; }
.filter-panel-shell--modal .scope-required { color: #ef4444; }
.filter-panel-shell--modal .scope-input { height: 38px; }
.filter-panel-shell--modal .panel-footer { padding: 16px 28px; background: transparent; flex-shrink: 0; }
.filter-panel-shell--modal .btn { border-radius: 4px; min-height: 34px; }

@media (max-width: 600px) {
  .filter-panel-shell--modal .filter-panel {
    min-height: 420px;
    max-height: calc(100vh - 32px);
    max-height: calc(100dvh - 32px);
  }
  .filter-panel-shell--modal .panel-header,
  .filter-panel-shell--modal .panel-content { padding: 16px 20px; }
  .filter-panel-shell--modal .scope-form { grid-template-columns: minmax(0, 1fr); }
  .filter-panel-shell--modal .panel-footer { padding: 14px 20px; flex-wrap: wrap; gap: 8px; }
}

@media (min-width: 601px) and (max-height: 500px) {
  .filter-panel-shell--modal .filter-panel { min-height: calc(100vh - 80px); }
}

@media (max-width: 600px) and (max-height: 451px) {
  .filter-panel-shell--modal .filter-panel { min-height: calc(100vh - 32px); }
}

.panel-slide-enter-active,
.panel-slide-leave-active {
  transition: opacity 0.2s ease;
}

.panel-slide-enter-active .filter-panel,
.panel-slide-leave-active .filter-panel {
  transition: transform 0.3s ease;
}

.panel-slide-enter-from,
.panel-slide-leave-to {
  opacity: 1;
}

.panel-slide-enter-from .filter-panel,
.panel-slide-leave-to .filter-panel {
  transform: translateX(-100%);
}

.filter-panel-shell--modal.panel-slide-enter-from .filter-panel,
.filter-panel-shell--modal.panel-slide-leave-to .filter-panel {
  transform: translateY(12px);
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border-color, rgba(64, 158, 255, 0.2));
  background: rgba(64, 158, 255, 0.05);
}

.panel-heading {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
}

.panel-dashboard-name {
  margin: 0;
  min-width: 0;
  font-size: 18px;
  font-weight: 700;
  color: #ffffff;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.panel-close {
  flex: 0 0 28px;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  color: var(--text-muted, #8cb4e6);
  transition: all 0.2s;
}

.panel-close:hover {
  background: rgba(64, 158, 255, 0.1);
  color: var(--accent-cyan, #00d4ff);
}

.panel-close svg {
  width: 16px;
  height: 16px;
}

.panel-content {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
}

.panel-section {
  margin-bottom: 0;
}

.panel-header-status {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--text-secondary, #94a3b8);
  max-width: 50%;
  margin-left: auto;
}

.panel-header-status.is-error {
  color: #fb8b8b;
}

.panel-header-status.is-hint {
  color: #fcd34d;
}

.panel-loading-text {
  margin: 0;
  min-width: 0;
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.route-meta-spinner {
  flex: 0 0 14px;
  width: 14px;
  height: 14px;
  border: 2px solid rgba(0, 212, 255, 0.22);
  border-top-color: rgba(0, 212, 255, 0.95);
  border-radius: 50%;
  animation: route-meta-spin 0.75s linear infinite;
}

@keyframes route-meta-spin {
  to {
    transform: rotate(360deg);
  }
}

.route-meta-retry {
  flex: none;
  height: 26px;
  padding: 0 8px;
  border: 1px solid rgba(0, 212, 255, 0.25);
  border-radius: 6px;
  background: rgba(0, 212, 255, 0.12);
  color: var(--text-primary, #e6f4ff);
  cursor: pointer;
}

.route-meta-retry:hover {
  border-color: rgba(0, 212, 255, 0.45);
  background: rgba(0, 212, 255, 0.18);
}

/* ----------------------------------------------------------------------
 *  查询字段表单（沿用「数据范围」section 的紧凑表单样式）
 *  形态：label 在上 / input 在下，36px 输入高度，6px 圆角，纯净卡片质感
 * -------------------------------------------------------------------- */
.scope-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.scope-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: opacity 0.2s ease;
}

.scope-row.is-disabled {
  opacity: 0.5;
}

.scope-label {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--text-muted, #8cb4e6);
  cursor: pointer;
  user-select: none;
}

.scope-required {
  color: var(--accent-cyan, #00d4ff);
  font-weight: 600;
  font-size: 11px;
  line-height: 1;
}

.field-input-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
}

.field-input-main {
  flex: 1;
  min-width: 0;
}

/*
 * 「按需唤起键盘」icon：所有筛选项默认不产生文本输入焦点，只有真要打字的字段
 *（number / date / searchable）才多这个按钮；点它切出输入框并 focus() 才主动唤起系统键盘。
 * 尺寸 28×28 是为遥控器/手指在大屏上更好点。
 * chrome70 硬门槛：不用 :focus-visible / :is() / gap，只用静态色 + transition。
 */
/*
 * 固定槽位：宽度恒定，按钮可有可无都不影响控件框宽（见模板里的注释）。
 * `flex: 0 0 <w>` 是宽度不变的关键 —— 不要改成 `width` + `display:none` 之类会塌缩的写法。
 */
.scope-field-slot {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
}

.scope-field-slot--keyboard {
  flex: 0 0 28px;
  width: 28px;
  height: 28px;
}

.scope-field-slot--clear {
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
}

.scope-keyboard-trigger {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid var(--border-color, rgba(64, 158, 255, 0.2));
  border-radius: 6px;
  background: var(--card-bg, rgba(64, 158, 255, 0.05));
  color: var(--text-secondary, #8cb4e6);
  cursor: pointer;
  transition: color 0.2s, border-color 0.2s;
}

.scope-keyboard-trigger:hover:not(:disabled) {
  color: var(--accent-cyan, #00d4ff);
  border-color: var(--accent-cyan, #00d4ff);
}

.scope-keyboard-trigger:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/*
 * 数字/日期的只读展示盒：复用 `.scope-input` 的盒子尺寸与配色，但不聚焦、不弹键盘。
 * 类名 `.combobox-input-display-text` 是**故意复用** Combobox 展示层的 DOM 契约。
 */
.scope-input--display {
  display: flex;
  align-items: center;
  white-space: nowrap;
  overflow-x: auto;
  overflow-y: hidden;
  cursor: default;
  scrollbar-width: thin;
  scrollbar-color: rgba(0, 212, 255, 0.45) transparent;
}

.scope-input--display .combobox-input-display-text {
  display: inline-block;
  min-width: min-content;
  padding-right: 2px;
}

.scope-input--display.is-placeholder .combobox-input-display-text {
  color: var(--text-muted, #6b8cae);
  font-size: 12px;
}

.field-clear-btn {
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted, #8cb4e6);
  cursor: pointer;
  transition: color 0.2s, background 0.2s;
}

.field-clear-btn:hover {
  color: var(--accent-cyan, #00d4ff);
  background: rgba(64, 158, 255, 0.1);
}

.field-clear-btn svg {
  width: 12px;
  height: 12px;
}

/* 统一输入控件（text / number / date / select 共用基础样式） */
.scope-input {
  width: 100%;
  height: 36px;
  padding: 0 10px;
  background: var(--card-bg, rgba(64, 158, 255, 0.05));
  border: 1px solid var(--border-color, rgba(64, 158, 255, 0.2));
  border-radius: 6px;
  color: var(--text-primary, #e6f4ff);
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

.scope-input::placeholder {
  color: var(--text-muted, #6b8cae);
  font-size: 12px;
}

.scope-input:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  background: rgba(13, 25, 41, 0.4);
}

.scope-input:hover:not(:disabled) {
  border-color: rgba(0, 212, 255, 0.45);
}

/* #13「维修专属样式」勾选型字段：与同排 .scope-input 保持同一行高与字色。
   用原生 checkbox + `accent-color`（Chrome 93+；老内核退化为默认蓝色勾选框，
   仍可正常勾选与识别，不会丢失交互）。 */
.scope-checkbox {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  color: var(--text-secondary, #b8cbe0);
  font-size: 13px;
  line-height: 1.3;
  cursor: pointer;
  user-select: none;
}

.scope-checkbox input {
  width: 16px;
  height: 16px;
  margin: 0;
  flex: 0 0 auto;
  cursor: pointer;
  accent-color: var(--accent-cyan, #00d4ff);
}

.scope-checkbox input:disabled {
  cursor: not-allowed;
}

.scope-input:focus {
  border-color: var(--accent-cyan, #00d4ff);
  box-shadow: 0 0 0 2px rgba(0, 212, 255, 0.18);
  background: var(--card-bg, rgba(10, 30, 61, 0.7));
}

.scope-input option {
  background: var(--secondary-bg, #0d1929);
  color: var(--text-primary, #e6f4ff);
}

/* combobox 内嵌下拉箭头（保留用于 .scope-combobox class 兼容） */
.scope-combobox { padding-right: 26px; }

/* number 隐藏浏览器默认 spinner */
.scope-input[type="number"]::-webkit-inner-spin-button,
.scope-input[type="number"]::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
.scope-input[type="number"] { -moz-appearance: textfield; }

/* 专业日期选择器（深色模式下高对比度图标） */
.scope-date {
  color-scheme: dark;
  padding-right: 6px;
}
.scope-date::-webkit-calendar-picker-indicator {
  filter: invert(0.85) sepia(0.4) saturate(2) hue-rotate(160deg);
  cursor: pointer;
  opacity: 0.7;
  transition: opacity 0.2s ease;
}
.scope-date:hover:not(:disabled)::-webkit-calendar-picker-indicator { opacity: 1; }

/* select 下拉箭头 (深色主题适配) */
select.scope-input {
  background-image: url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%2300d4ff'%3E%3Cpath d='M7 10l5 5 5-5z'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 8px center;
  background-size: 12px;
  padding-right: 26px;
}
select.scope-input option {
  background: var(--primary-bg, #0a1e3d);
  color: var(--text-primary, #ffffff);
  padding: 8px;
}

select.scope-input.scope-multi-select {
  height: 104px;
  padding: 6px 8px;
  background-image: none;
  cursor: default;
}

select.scope-input.scope-multi-select option:checked {
  background: color-mix(in srgb, var(--accent-cyan, #00d4ff) 28%, var(--primary-bg, #0a1e3d));
  color: var(--text-primary, #ffffff);
}

.panel-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 16px 20px;
  border-top: 1px solid var(--border-color, rgba(64, 158, 255, 0.2));
  background: rgba(64, 158, 255, 0.03);
}

.panel-clear-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn {
  height: 36px;
  padding: 0 20px;
  border-radius: 6px;
  border: none;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;
}

.btn-ghost {
  background: transparent;
  border: 1px solid var(--border-color, rgba(64, 158, 255, 0.3));
  color: var(--text-secondary, #8cb4e6);
}

.btn-ghost:hover {
  background: var(--card-bg, rgba(64, 158, 255, 0.1));
  border-color: var(--accent-cyan, #00d4ff);
  color: var(--text-primary, #e6f4ff);
}

.btn-primary {
  background: linear-gradient(135deg, var(--accent-cyan, #00d4ff), #0099ff);
  color: #001122;
  font-weight: 600;
}

.btn-primary:hover:not(:disabled) {
  box-shadow: 0 4px 12px rgba(0, 212, 255, 0.3);
  transform: translateY(-1px);
}

.btn-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  transform: none;
  box-shadow: none;
}
</style>
