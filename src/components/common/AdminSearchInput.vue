<script setup lang="ts">
import { IconSearch, IconX } from '@tabler/icons-vue'
import { ref } from 'vue'

withDefaults(defineProps<{
  modelValue: string
  placeholder?: string
  ariaLabel?: string
  showSearchIcon?: boolean
}>(), { placeholder: '', ariaLabel: '搜索', showSearchIcon: false })

const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const input = ref<HTMLInputElement | null>(null)
function clear() {
  emit('update:modelValue', '')
  input.value?.focus()
}
</script>

<template>
  <span class="admin-search-input a-input">
    <IconSearch v-if="showSearchIcon" class="admin-search-input-icon" :size="15" aria-hidden="true" />
    <input ref="input" :value="modelValue" :placeholder="placeholder" :aria-label="ariaLabel" @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)" />
    <button v-if="modelValue" type="button" class="admin-search-input-clear" :aria-label="`清除${ariaLabel}`" title="清除搜索内容" @mousedown.prevent @click="clear"><IconX :size="14" aria-hidden="true" /></button>
  </span>
</template>

<style scoped>
.admin-search-input.a-input { position: relative; display: inline-flex; align-items: center; gap: 8px; width: var(--admin-search-width, 200px); min-width: 0; }
.admin-search-input:focus-within { border-color: var(--a-blue); }
.admin-search-input input { min-width: 0; width: 100%; height: 33px; padding: 0 22px 0 0; border: 0; outline: 0; background: none; color: inherit; font: inherit; }
/* 焦点由外层完整边框显示，避免全局焦点环套在内部文字输入区域。 */
.admin-search-input input:focus { outline: none; box-shadow: none; }
.admin-search-input-clear { position: absolute; right: 7px; display: grid; place-items: center; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 50%; background: transparent; color: #94a3b8; cursor: pointer; opacity: 0; pointer-events: none; transition: opacity .15s ease, color .15s ease, background .15s ease; }
.admin-search-input:hover .admin-search-input-clear, .admin-search-input:focus-within .admin-search-input-clear { opacity: 1; pointer-events: auto; }
.admin-search-input-clear:hover { background: rgba(148, 163, 184, .14); color: #edf2f7; }
.admin-search-input-clear:focus-visible { opacity: 1; outline: 2px solid #75c9e9; outline-offset: 1px; }
.admin-search-input-icon { flex: none; color: #94a3b8; }
@media (prefers-reduced-motion: reduce) { .admin-search-input-clear { transition-duration: .01ms; } }
</style>
