<script setup lang="ts">
defineProps<{
  currentPage: number
  totalPages: number
  pageInput: string
  label: string
  disabled?: boolean
}>()

defineEmits<{
  'update:pageInput': [value: string]
  first: []
  previous: []
  next: []
  last: []
  commit: []
}>()
</script>

<template>
  <footer class="feeder-detail-pagination" :aria-label="label">
    <button
      type="button"
      class="feeder-detail-pagination-button"
      :disabled="disabled || currentPage <= 1"
      aria-label="首页"
      @click="$emit('first')"
    >
      首页
    </button>
    <button
      type="button"
      class="feeder-detail-pagination-button"
      :disabled="disabled || currentPage <= 1"
      aria-label="上一页"
      @click="$emit('previous')"
    >
      上一页
    </button>
    <input
      :value="pageInput"
      class="feeder-detail-pagination-input"
      type="text"
      :disabled="disabled"
      inputmode="numeric"
      pattern="[0-9]*"
      aria-label="当前页码"
      @input="$emit('update:pageInput', ($event.target as HTMLInputElement).value)"
      @keydown.enter.prevent="$emit('commit')"
      @blur="$emit('commit')"
    >
    <span class="feeder-detail-pagination-separator" aria-hidden="true">/</span>
    <span class="feeder-detail-pagination-total" aria-label="总页数">{{ totalPages }}</span>
    <button
      type="button"
      class="feeder-detail-pagination-button"
      :disabled="disabled || currentPage >= totalPages"
      aria-label="下一页"
      @click="$emit('next')"
    >
      下一页
    </button>
    <button
      type="button"
      class="feeder-detail-pagination-button"
      :disabled="disabled || currentPage >= totalPages"
      aria-label="末页"
      @click="$emit('last')"
    >
      末页
    </button>
  </footer>
</template>

<style scoped>
.feeder-detail-pagination {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  min-width: 0;
  margin-top: 4px;
  padding-top: 4px;
  border-top: none;
}
</style>
