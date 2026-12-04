<script setup lang="ts">
import { computed, ref } from 'vue'

const props = withDefaults(
  defineProps<{
    modelValue: string
    inputId?: string
    placeholder?: string
    disabled?: boolean
    min?: string
    max?: string
  }>(),
  {
    placeholder: '请选择日期',
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const inputRef = ref<HTMLInputElement | null>(null)

const displayValue = computed(() => props.modelValue || '')

function openPicker(): void {
  if (props.disabled) return
  inputRef.value?.showPicker?.()
}

function handleInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLInputElement).value)
}
</script>

<template>
  <div class="date-field" :class="{ 'is-disabled': disabled }">
    <input
      ref="inputRef"
      :id="inputId"
      class="date-field__input"
      type="date"
      :value="displayValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :min="min"
      :max="max"
      @input="handleInput"
      @click="openPicker"
    />
    <button
      type="button"
      class="date-field__trigger"
      :disabled="disabled"
      aria-label="打开日期选择器"
      @click="openPicker"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path
          fill="currentColor"
          d="M7 2a1 1 0 0 1 1 1v1h8V3a1 1 0 1 1 2 0v1h1.5A2.5 2.5 0 0 1 22 6.5v13A2.5 2.5 0 0 1 19.5 22h-15A2.5 2.5 0 0 1 2 19.5v-13A2.5 2.5 0 0 1 4.5 4H6V3a1 1 0 0 1 1-1Zm12.5 7H4.5v10.5c0 .276.224.5.5.5h15a.5.5 0 0 0 .5-.5V9ZM6 6h13.5a.5.5 0 0 1 .5.5V7H5.5v-.5A.5.5 0 0 1 6 6Z"
        />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.date-field {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
}

.date-field__input {
  width: 100%;
  height: 36px;
  padding: 0 40px 0 10px;
  border: 1px solid var(--border-color, rgba(64, 158, 255, 0.2));
  border-radius: 6px;
  background: var(--card-bg, rgba(64, 158, 255, 0.05));
  color: var(--text-primary, #e6f4ff);
  font-size: 13px;
  font-family: inherit;
  box-sizing: border-box;
  outline: none;
  color-scheme: dark;
  cursor: pointer;
  transition: border-color 0.2s, box-shadow 0.2s, background 0.2s;
}

.date-field__input:focus {
  border-color: var(--accent-color, #00d4ff);
  box-shadow: 0 0 0 2px rgba(0, 212, 255, 0.15);
}

.date-field__input:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.date-field__input::-webkit-calendar-picker-indicator {
  opacity: 0;
  position: absolute;
  right: 0;
  width: 40px;
  height: 100%;
  cursor: pointer;
}

.date-field__trigger {
  position: absolute;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 6px;
  background: rgba(0, 212, 255, 0.12);
  color: var(--accent-color, #00d4ff);
  cursor: pointer;
  transition: background 0.2s, color 0.2s;
}

.date-field__trigger:hover:not(:disabled) {
  background: rgba(0, 212, 255, 0.22);
}

.date-field__trigger:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.date-field.is-disabled .date-field__input {
  cursor: not-allowed;
}
</style>
