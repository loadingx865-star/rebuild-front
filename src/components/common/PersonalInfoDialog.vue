<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { fetchUserProfile } from '@/api/auth'
import { useAuthStore } from '@/store'
import UserAccountDialog from '@/components/common/UserAccountDialog.vue'

const emit = defineEmits<{ close: [] }>()
const authStore = useAuthStore()
const profileLoading = ref(false)
const profileError = ref('')
const profile = computed(() => authStore.userProfile)
// 后端 `GET /v1/auth/me` 新增的可读角色名（`auth_role.display_name`，如 `Board test KBN-15 local reader`）。
// 类型仍由后端 lane 维护的 `UserProfile` 定义，这里用局部交叉类型窄化，避免前端先于声明文件改动而编译失败。
type ReadableRoleNames = { roleNames?: unknown }
// 后端尚未上线 `roleNames` 时的最后兜底：保留既有中文映射，其余显示原始 code。
const fallbackRoleNames: Record<string, string> = { ADMIN: '系统管理员', PORTAL_GOVERNANCE_ADMIN: '系统管理员' }
const roles = computed(() => {
  const current = profile.value
  if (!current) return []
  const readable = (current as typeof current & ReadableRoleNames).roleNames
  const names = Array.isArray(readable)
    ? readable.filter((name): name is string => typeof name === 'string' && name.trim() !== '')
    : []
  if (names.length) return names
  return current.roleCodes.map((code) => fallbackRoleNames[code] ?? code)
})
let disposed = false

async function loadProfile(): Promise<void> {
  if (profileLoading.value) return
  profileLoading.value = true
  profileError.value = ''
  const token = authStore.token
  try {
    const response = await fetchUserProfile()
    if (disposed || authStore.token !== token) return
    if (response.success && response.data) authStore.setUserProfile(response.data)
    else profileError.value = response.message || '个人信息加载失败，请重试'
  } catch {
    if (!disposed) profileError.value = '个人信息加载失败，请稍后重试'
  } finally {
    profileLoading.value = false
  }
}

onMounted(() => { void loadProfile() })
onBeforeUnmount(() => { disposed = true })
</script>

<template>
  <UserAccountDialog title="个人信息" title-id="personal-profile-title" @close="emit('close')">
    <div class="personal-panel" :aria-busy="profileLoading">
      <div v-if="profileLoading" class="personal-panel-loading" role="status" aria-live="polite">
        <span class="personal-loading-spinner" aria-hidden="true" />
        <span>正在加载个人信息...</span>
      </div>
      <div v-if="profileError" class="personal-error" role="alert">{{ profileError }} <button type="button" class="personal-retry" @click="loadProfile">重试</button></div>
      <dl v-if="profile" class="personal-details">
        <div><dt>姓名</dt><dd>{{ profile.displayName || '—' }}</dd></div>
        <div><dt>账号</dt><dd>{{ profile.account }}</dd></div>
        <div><dt>角色</dt><dd><template v-if="roles.length"><span v-for="role in roles" :key="role" class="personal-role">{{ role }}</span></template><template v-else>未分配角色</template></dd></div>
      </dl>
    </div>
  </UserAccountDialog>
</template>

<style scoped>
.personal-panel { position: relative; min-height: 120px; padding: 20px 22px; }
.personal-panel-loading { position: absolute; top: 0; right: 0; bottom: 0; left: 0; z-index: 1; display: flex; align-items: center; justify-content: center; gap: 9px; background: rgba(23, 32, 44, .82); color: #b7d5ff; font-size: 13px; }
.personal-loading-spinner { width: 18px; height: 18px; border: 2px solid rgba(147, 197, 253, .25); border-top-color: #60a5fa; border-radius: 50%; animation: personal-loading-spin .75s linear infinite; }
@keyframes personal-loading-spin { to { transform: rotate(360deg); } }
.personal-details { margin: 0; }
.personal-details > div { display: flex; padding: 14px 0; border-bottom: 1px solid #283344; }
.personal-details dt { width: 82px; flex: none; color: #9aa8ba; }
.personal-details dd { min-width: 0; margin: 0; overflow-wrap: anywhere; word-break: break-word; }
.personal-role { display: inline-block; margin: 0 6px 4px 0; padding: 2px 8px; border-radius: 4px; background: #24334b; color: #b7d5ff; }
.personal-error { margin: 14px 0 0; color: #fb8b8b; overflow-wrap: anywhere; }
.personal-retry { padding: 0 4px; border: 0; background: transparent; color: #93c5fd; cursor: pointer; font: inherit; }
.personal-retry:focus-visible { outline: 2px solid #75c9e9; outline-offset: 2px; }
</style>
