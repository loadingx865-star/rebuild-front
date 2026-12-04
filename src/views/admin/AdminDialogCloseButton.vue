<script setup lang="ts">
import { IconX } from '@tabler/icons-vue'

withDefaults(defineProps<{ label?: string; disabled?: boolean }>(), { label: '关闭', disabled: false })
</script>

<template>
  <button type="button" class="dialog-close-button" :aria-label="label" :title="label" :disabled="disabled">
    <IconX :size="18" aria-hidden="true" />
  </button>
</template>

<style scoped>
.dialog-close-button {
  display: grid;
  place-items: center;
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--a-faint, #64748b);
  cursor: pointer;
}
.dialog-close-button:hover:not(:disabled) { background: var(--a-surface2, #1a2332); color: var(--a-text, #edf2f7); }
.dialog-close-button:disabled { opacity: .5; cursor: not-allowed; }
.dialog-close-button:focus { outline: 2px solid #75c9e9; outline-offset: 2px; }
.dialog-close-button svg { width: 18px; height: 18px; }
</style>
