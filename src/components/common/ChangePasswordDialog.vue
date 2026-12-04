<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { changePassword } from '@/api/auth'
import { clearAuthSession } from '@/security/authSessionRenewal'
import { useAuthStore } from '@/store'
import UserAccountDialog from '@/components/common/UserAccountDialog.vue'

const emit = defineEmits<{ close: [] }>()
const router = useRouter()
const authStore = useAuthStore()
const passwordError = ref('')
const pending = ref(false)
const oldPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const oldPasswordInput = ref<HTMLInputElement | null>(null)
let disposed = false

function close(): void {
  if (!pending.value) emit('close')
}

async function submitPassword(): Promise<void> {
  if (pending.value) return
  passwordError.value = ''
  if (!oldPassword.value) passwordError.value = '请输入原密码'
  else if (Array.from(newPassword.value).length < 8 || Array.from(newPassword.value).length > 128
    || !newPassword.value.trim() || /[\u0000-\u001f\u007f-\u009f]/.test(newPassword.value)) {
    passwordError.value = '新密码须为 8–128 个字符，不能全为空白或包含控制字符'
  } else if (oldPassword.value === newPassword.value) passwordError.value = '新密码不能与原密码相同'
  else if (newPassword.value !== confirmPassword.value) passwordError.value = '两次输入的新密码不一致'
  if (passwordError.value) return

  pending.value = true
  const token = authStore.token
  try {
    const response = await changePassword({ oldPassword: oldPassword.value, newPassword: newPassword.value })
    if (disposed || authStore.token !== token) return
    if (!response.success || response.code !== 204) {
      passwordError.value = response.message || '密码修改失败，请稍后重试'
      return
    }
    oldPassword.value = newPassword.value = confirmPassword.value = ''
    clearAuthSession()
    await router.replace({ path: '/login', query: { reason: 'password-changed' } })
    emit('close')
  } catch {
    passwordError.value = '密码修改失败，请稍后重试'
  } finally {
    pending.value = false
  }
}

onMounted(async () => {
  await nextTick()
  if (!disposed) oldPasswordInput.value?.focus()
})
onBeforeUnmount(() => {
  disposed = true
  oldPassword.value = newPassword.value = confirmPassword.value = ''
})
</script>

<template>
  <UserAccountDialog title="修改密码" title-id="personal-password-title" :pending="pending" @close="close">
    <form id="personal-password-form" class="personal-panel" :aria-busy="pending" novalidate @submit.prevent="submitPassword">
      <div v-if="pending" class="personal-panel-loading" role="status" aria-live="polite">
        <span class="personal-loading-spinner" aria-hidden="true" />
        <span>正在提交...</span>
      </div>
      <p id="personal-password-note" class="personal-note">仅支持本地账号修改密码；IAM 账号请前往统一认证系统修改。修改成功后需重新登录。</p>
      <input class="personal-username" type="text" name="username" :value="authStore.userProfile?.account" autocomplete="username" tabindex="-1" aria-hidden="true" readonly />
      <label for="personal-old-password">原密码</label>
      <input id="personal-old-password" ref="oldPasswordInput" v-model="oldPassword" type="password" autocomplete="current-password" placeholder="请输入原密码" :disabled="pending" required />
      <label for="personal-new-password">新密码</label>
      <input id="personal-new-password" v-model="newPassword" type="password" autocomplete="new-password" placeholder="请输入 8–128 个字符的新密码" aria-describedby="personal-password-note" :disabled="pending" required />
      <label for="personal-confirm-password">确认新密码</label>
      <input id="personal-confirm-password" v-model="confirmPassword" type="password" autocomplete="new-password" placeholder="请再次输入新密码" :disabled="pending" required />
      <p v-if="passwordError" class="personal-error" role="alert">{{ passwordError }}</p>
    </form>
    <template #footer="{ close: closeDialog }">
      <footer class="personal-actions">
        <button type="button" :disabled="pending" @click="closeDialog">取消</button>
        <button type="submit" form="personal-password-form" class="primary" :disabled="pending">{{ pending ? '提交中...' : '确认修改' }}</button>
      </footer>
    </template>
  </UserAccountDialog>
</template>

<style scoped>
.personal-panel { position: relative; padding: 20px 22px; }
.personal-panel-loading { position: absolute; top: 0; right: 0; bottom: 0; left: 0; z-index: 1; display: flex; align-items: center; justify-content: center; gap: 9px; background: rgba(23, 32, 44, .82); color: #b7d5ff; font-size: 13px; }
.personal-loading-spinner { width: 18px; height: 18px; border: 2px solid rgba(147, 197, 253, .25); border-top-color: #60a5fa; border-radius: 50%; animation: personal-loading-spin .75s linear infinite; }
@keyframes personal-loading-spin { to { transform: rotate(360deg); } }
.personal-note { margin: 0 0 18px; color: #9aa8ba; font-size: 12px; line-height: 1.8; }
.personal-panel label { display: block; margin: 16px 0 7px; }
.personal-panel input { width: 100%; height: 40px; padding: 0 12px; border: 1px solid #394658; border-radius: 5px; background: #111925; color: #edf2f7; font: inherit; }
.personal-panel input::placeholder { color: #7c8ba1; }
.personal-panel .personal-username { display: none; }
.personal-error { margin: 14px 0 0; color: #fb8b8b; overflow-wrap: anywhere; }
.personal-actions { display: flex; justify-content: flex-end; padding: 20px 22px; border-top: 1px solid #283344; }
.personal-actions button { min-height: 36px; margin-left: 10px; padding: 0 16px; border: 1px solid #394658; border-radius: 5px; background: #1d2736; color: #edf2f7; }
.personal-actions .primary { border-color: #3b82f6; background: #3b82f6; color: #fff; }
.personal-actions button { cursor: pointer; font: inherit; }
.personal-actions button:disabled, .personal-panel input:disabled { opacity: .55; cursor: not-allowed; }
.personal-actions button:focus-visible, .personal-panel input:focus { outline: 2px solid #75c9e9; outline-offset: 2px; }
</style>
