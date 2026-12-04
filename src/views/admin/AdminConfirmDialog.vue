<script setup lang="ts">
import AdminDialogCloseButton from './AdminDialogCloseButton.vue'
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { IconAlertTriangle } from '@tabler/icons-vue'

const props = withDefaults(defineProps<{
  title: string
  message: string
  description?: string
  confirmText: string
  pending?: boolean
  danger?: boolean
}>(), { description: '', pending: false, danger: false })
const emit = defineEmits<{ cancel: []; confirm: [] }>()
const dialog = ref<HTMLElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)
const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
function close() { if (!props.pending) emit('cancel') }
function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
  } else if (event.key === 'Tab') {
    const buttons = dialog.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
    const first = buttons?.[0]
    const last = buttons?.[buttons.length - 1]
    if (!first || !last) { event.preventDefault(); return }
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }
}
onMounted(async () => { await nextTick(); cancelButton.value?.focus() })
onBeforeUnmount(() => { void nextTick(() => { if (previousFocus?.isConnected) previousFocus.focus() }) })
</script>

<template>
  <Transition name="app-dialog" appear>
    <div class="a-modal-backdrop" @click.self="close">
      <section ref="dialog" class="a-modal admin-confirm-modal" role="dialog" aria-modal="true" :aria-label="title" @keydown="handleKeydown">
        <header><h2>{{ title }}</h2><AdminDialogCloseButton :disabled="pending" @click="close" /></header>
        <div class="modal-body admin-confirm-body" :class="{ danger }">
          <IconAlertTriangle :size="40" aria-hidden="true" />
          <strong>{{ message }}</strong>
          <small v-if="description" class="a-note">{{ description }}</small>
        </div>
        <footer>
          <button ref="cancelButton" type="button" class="a-button" :disabled="pending" @click="close">取消</button>
          <button type="button" class="a-button primary" :class="{ 'delete-confirm': danger }" :aria-busy="pending" :disabled="pending" @click="!pending && emit('confirm')">{{ confirmText }}</button>
        </footer>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.admin-app .admin-confirm-modal{width:420px;max-width:100%}
.admin-app .admin-confirm-body{justify-items:center;gap:8px;text-align:center}
.admin-confirm-body svg{color:#f6b73c}
.admin-confirm-body.danger svg{color:#fb777c}
.admin-confirm-body strong,.admin-confirm-body small{max-width:100%;overflow-wrap:anywhere}
.admin-confirm-body strong{font-size:14px}
.admin-app .admin-confirm-modal .delete-confirm{background:#f87171;border-color:#f87171;color:#fff}
</style>
