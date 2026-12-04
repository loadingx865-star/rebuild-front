<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { logoutSession } from '@/api/auth'
import { clearAuthSession } from '@/security/authSessionRenewal'
import { revokeAndClearSession } from '@/security/logout'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()
const router = useRouter()
const pending = ref(false)
const error = ref(false)
const cancelButton = ref<HTMLButtonElement | null>(null)

watch(() => props.open, async (open) => {
  if (open) {
    error.value = false
    await nextTick()
    cancelButton.value?.focus()
  }
})

function close(): void {
  if (pending.value) return
  error.value = false
  emit('close')
}

async function confirm(): Promise<void> {
  if (pending.value) return
  pending.value = true
  error.value = false
  try {
    const loggedOut = await revokeAndClearSession(logoutSession, clearAuthSession, () => router.replace('/login'))
    if (!loggedOut) error.value = true
  } catch {
    error.value = true
  } finally {
    pending.value = false
  }
}

function dialogHost(): Element {
  return document.fullscreenElement ?? document.body
}
</script>

<template>
  <Teleport :to="dialogHost()">
    <Transition name="app-dialog" appear>
    <div v-if="open" class="logout-dialog-backdrop" @click.self="close" @keydown.esc.stop="close">
      <div
        class="logout-dialog" role="dialog" aria-modal="true"
        aria-labelledby="logout-dialog-title" aria-describedby="logout-dialog-description">
        <h2 id="logout-dialog-title">退出登录</h2>
        <div class="logout-dialog-content">
        <p id="logout-dialog-description">确定要退出当前账号吗？</p>
        <p v-if="error" class="logout-dialog-error" role="alert">退出失败，请稍后重试。</p>
        </div>
        <div class="logout-dialog-actions">
          <button ref="cancelButton" type="button" :disabled="pending" @click="close">取消</button>
          <button type="button" class="logout-dialog-confirm" :disabled="pending" @click="confirm">
            {{ pending ? '退出中...' : '确认退出' }}
          </button>
        </div>
      </div>
    </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.logout-dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(0, 0, 0, .65);
  color: #edf2f7;
  font: 13px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', sans-serif;
}
.logout-dialog-backdrop * { box-sizing: border-box; }
.logout-dialog {
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - 32px);
  overflow: hidden;
  width: min(100%, 390px);
  padding: 20px;
  border: 1px solid #394658;
  border-radius: 8px;
  background: #17202c;
  box-shadow: 0 24px 65px rgba(0, 0, 0, .5);
}
.logout-dialog h2 { margin: 0 0 14px; font-size: 16px; }
.logout-dialog-content { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; }
.logout-dialog p { margin: 0; color: #9aa8ba; }
.logout-dialog .logout-dialog-error { margin-top: 10px; color: #fb8b8b; }
.logout-dialog-actions { flex: none; display: flex; justify-content: flex-end; gap: 10px; margin-top: 24px; }
.logout-dialog-actions button {
  min-height: 34px;
  padding: 0 13px;
  border: 1px solid #283344;
  border-radius: 5px;
  background: #1d2736;
  color: #edf2f7;
  cursor: pointer;
  font: inherit;
}
.logout-dialog-actions .logout-dialog-confirm { border-color: #3b82f6; background: #3b82f6; color: #fff; }
.logout-dialog-actions button:disabled { opacity: .55; cursor: not-allowed; }
.logout-dialog-actions button:focus-visible { outline: 2px solid #75c9e9; outline-offset: 2px; }
</style>
