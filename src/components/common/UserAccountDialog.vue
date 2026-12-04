<script setup lang="ts">
import { IconX } from '@tabler/icons-vue'
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps<{
  title: string
  titleId: string
  pending?: boolean
  layout?: 'content' | 'data-table'
}>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const visible = ref(true)
const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null

function close(): void {
  if (!props.pending) visible.value = false
}

function trapFocus(event: KeyboardEvent): void {
  if (event.key !== 'Tab') return
  const targets = dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled):not([tabindex="-1"]), input:not(:disabled):not([tabindex="-1"]), [tabindex="0"]')
  if (!targets?.length) {
    event.preventDefault()
    dialog.value?.focus()
    return
  }
  const first = targets[0]!
  const last = targets[targets.length - 1]!
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(async () => {
  await nextTick()
  closeButton.value?.focus()
})
onBeforeUnmount(() => {
  if (previousFocus?.isConnected) previousFocus.focus()
})

function dialogHost(): Element {
  return document.fullscreenElement ?? document.body
}
</script>

<template>
  <Teleport :to="dialogHost()">
    <Transition name="app-dialog" appear @after-leave="emit('close')">
    <div v-if="visible" class="personal-dialog-backdrop" :class="{ 'personal-dialog-backdrop--data-table': layout === 'data-table' }" @click.self="close" @keydown.esc.stop="close" @keydown="trapFocus">
      <section ref="dialog" class="personal-dialog" role="dialog" aria-modal="true" :aria-labelledby="titleId" tabindex="-1">
        <header class="personal-dialog-header">
          <h2 :id="titleId">{{ title }}</h2>
          <button ref="closeButton" type="button" class="personal-dialog-close" :aria-label="`关闭${title}弹窗`" :disabled="pending" @click="close"><IconX :size="20" /></button>
        </header>
        <div class="personal-dialog-content"><slot /></div>
        <slot name="footer" :close="close" />
      </section>
    </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.personal-dialog-backdrop { position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 10000; display: grid; place-items: center; padding: 16px; background: rgba(0, 0, 0, .65); color: #edf2f7; font: 13px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', sans-serif; }
.personal-dialog-backdrop :deep(*) { box-sizing: border-box; }
.personal-dialog { display: flex; flex-direction: column; width: 100%; max-width: 600px; max-height: calc(100vh - 32px); overflow: hidden; border: 1px solid #394658; border-radius: 10px; background: #17202c; box-shadow: 0 24px 65px rgba(0, 0, 0, .5); }
.personal-dialog-header { flex: none; display: flex; align-items: center; justify-content: space-between; padding: 18px 22px; border-bottom: 1px solid #283344; }
.personal-dialog-content { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; }
.personal-dialog > :deep(footer) { flex: none; }
.personal-dialog-header h2 { margin: 0; font-size: 17px; font-weight: 600; }
.personal-dialog-close { display: grid; place-items: center; padding: 4px; border: 0; background: transparent; color: #9aa8ba; cursor: pointer; }
.personal-dialog-close:disabled { opacity: .55; cursor: not-allowed; }
.personal-dialog-close:focus-visible { outline: 2px solid #75c9e9; outline-offset: 2px; }

/* Table dialogs reserve the same viewport before and after data arrives. */
.personal-dialog-backdrop--data-table .personal-dialog {
  width: calc(100vw - 48px);
  max-width: 2000px;
  height: calc(100vh - 48px);
  max-height: 1100px;
  min-width: 0;
  min-height: 0;
}
.personal-dialog-backdrop--data-table .personal-dialog-content {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
</style>
