<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { IconChevronDown, IconLock, IconLogout, IconUser } from '@tabler/icons-vue'
import { useAuthStore } from '@/store'
import LogoutConfirmDialog from '@/components/common/LogoutConfirmDialog.vue'
import PersonalInfoDialog from '@/components/common/PersonalInfoDialog.vue'
import ChangePasswordDialog from '@/components/common/ChangePasswordDialog.vue'

const authStore = useAuthStore()
const menuOpen = ref(false)
const logoutOpen = ref(false)
const accountDialog = ref<'profile' | 'password' | null>(null)
const accountTrigger = ref<HTMLButtonElement | null>(null)
let closeTimer: ReturnType<typeof window.setTimeout> | undefined
const accountName = computed(() => authStore.displayName || authStore.userProfile?.account || '管理员')
const accountCode = computed(() => authStore.userProfile?.account || '')
const accountInitial = computed(() => accountName.value.trim().slice(0, 1).toUpperCase() || 'A')
const accountRole = computed(() => authStore.userProfile?.roleCodes?.[0] === 'ADMIN' ? '系统管理员' : authStore.userProfile?.roleCodes?.[0] || '')

function closeOnOutsideClick(event: PointerEvent) {
  if (!(event.target instanceof Element) || !event.target.closest('.shared-user-menu')) menuOpen.value = false
}
function cancelMenuClose() {
  if (closeTimer !== undefined) {
    window.clearTimeout(closeTimer)
    closeTimer = undefined
  }
}
function openMenu() {
  cancelMenuClose()
  menuOpen.value = true
}
function scheduleMenuClose() {
  cancelMenuClose()
  closeTimer = window.setTimeout(() => {
    menuOpen.value = false
    closeTimer = undefined
  }, 140)
}
async function closeAccountDialog() {
  accountDialog.value = null
  await nextTick()
  accountTrigger.value?.focus()
}
onMounted(() => document.addEventListener('pointerdown', closeOnOutsideClick))
onUnmounted(() => {
  document.removeEventListener('pointerdown', closeOnOutsideClick)
  cancelMenuClose()
})
</script>

<template>
  <header class="shared-header">
    <div class="shared-brand">
      <img src="/brand-mark.svg" alt="MANUFACTURING OPS" />
      <span class="brand-divider" />
      <strong>制造运营看板</strong>
    </div>
    <div
class="shared-user-menu" @mouseenter="openMenu" @mouseleave="scheduleMenuClose"
      @keydown.esc="menuOpen = false">
      <button
ref="accountTrigger" class="shared-account-trigger" type="button" :aria-expanded="menuOpen" aria-haspopup="menu"
        @click.stop="openMenu">
        <span class="shared-account-avatar">{{ accountInitial }}</span><span class="shared-account-name">{{ accountName
          }}</span>
        <IconChevronDown class="shared-account-chevron" :size="14" aria-hidden="true" />
      </button>
      <div v-if="menuOpen" class="shared-account-menu" role="menu">
        <!-- <div class="shared-menu-header"><strong>{{ accountName }}</strong><small>{{ accountRole }}<template
              v-if="accountCode"> · {{ accountCode }}</template></small>
        </div> -->
        <button
class="shared-menu-item" type="button" role="menuitem"
          @click="menuOpen = false; accountDialog = 'profile'">
          <IconUser :size="18" aria-hidden="true" />个人信息
        </button>
        <button
class="shared-menu-item" type="button" role="menuitem"
          @click="menuOpen = false; accountDialog = 'password'">
          <IconLock :size="18" aria-hidden="true" />修改密码
        </button>
        <div class="shared-menu-divider" />
        <button
class="shared-menu-item danger" type="button" role="menuitem"
          @click="menuOpen = false; logoutOpen = true">
          <IconLogout :size="18" aria-hidden="true" />退出登录
        </button>
      </div>
    </div>
  </header>
  <LogoutConfirmDialog :open="logoutOpen" @close="logoutOpen = false" />
  <PersonalInfoDialog v-if="accountDialog === 'profile'" @close="closeAccountDialog" />
  <ChangePasswordDialog v-if="accountDialog === 'password'" @close="closeAccountDialog" />
</template>

<style scoped>
.shared-header {
  position: relative;
  z-index: 300;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 56px;
  flex: none;
  padding: 0 22px;
  border-bottom: 1px solid #202936;
  background: #0b0f17;
  color: #edf2f7;
  font: 13px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', sans-serif
}

.shared-header * {
  box-sizing: border-box
}

.shared-brand {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0
}

.shared-brand img {
  width: 112px;
  height: 25px;
  object-fit: contain
}

.shared-brand strong {
  font-size: 16px;
  font-weight: 600;
  white-space: nowrap
}

.brand-divider {
  width: 1px;
  height: 19px;
  flex: none;
  background: rgba(255, 255, 255, .2)
}

.shared-user-menu {
  position: relative;
  flex: none
}

.shared-account-trigger {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  padding: 4px 10px 4px 4px;
  border: 1px solid rgba(255, 255, 255, .1);
  border-radius: 20px;
  background: #131a26;
  color: #edf2f7;
  cursor: pointer;
  font: inherit
}

.shared-account-trigger:hover,
.shared-account-trigger[aria-expanded="true"] {
  background: #1a2332;
  border-color: rgba(255, 255, 255, .18)
}

.shared-account-avatar {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: none;
  border-radius: 50%;
  background: #485dc4;
  color: #fff;
  font-size: 11px
}

.shared-account-name {
  font-size: 12px;
  font-weight: 500
}

.shared-account-chevron {
  color: #64748b
}

.shared-account-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 400;
  min-width: 220px;
  padding: 6px;
  border: 1px solid rgba(255, 255, 255, .14);
  border-radius: 8px;
  background: #131a26;
  box-shadow: 0 12px 32px rgba(0, 0, 0, .5)
}

.shared-menu-header {
  padding: 10px 12px;
  margin-bottom: 6px;
  border-bottom: 1px solid rgba(255, 255, 255, .06)
}

.shared-menu-header strong,
.shared-menu-header small {
  display: block
}

.shared-menu-header small {
  margin-top: 3px;
  color: #64748b;
  font-size: 11px
}

.shared-menu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #94a3b8;
  text-align: left;
  cursor: pointer;
  font: inherit
}

.shared-menu-item:hover {
  background: #1a2332;
  color: #edf2f7
}

.shared-menu-item.danger {
  color: #f87171
}

.shared-menu-item.danger:hover {
  color: #fca5a5;
  background: rgba(239, 68, 68, .08)
}

.shared-menu-divider {
  height: 1px;
  margin: 6px 0;
  background: rgba(255, 255, 255, .06)
}

@media(max-width:650px) {
  .shared-header {
    padding: 0 12px;
    gap: 7px
  }

  .shared-brand {
    gap: 7px
  }

  .shared-brand img {
    width: 92px
  }

  .shared-brand strong {
    font-size: 12px
  }

  .shared-account-name,
  .shared-account-chevron {
    display: none
  }

  .shared-account-trigger {
    padding: 4px
  }
}

@media(max-width:480px) {
  .shared-header {
    padding: 0 10px
  }

  .shared-brand img {
    width: 82px
  }

  .shared-brand strong {
    display: none
  }
}
</style>
