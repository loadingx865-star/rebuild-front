<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { IconLayoutDashboard, IconSettings } from '@tabler/icons-vue'
import { useAuthStore } from '@/store'

defineProps<{ active: 'catalog' | 'settings' }>()
const router = useRouter()
const authStore = useAuthStore()
const canManage = computed(() => authStore.userProfile?.permissions?.some((key) => key.trim().toLowerCase() === 'admin:user:manage') ?? false)
</script>

<template>
  <nav class="section-navigation" aria-label="主导航">
    <button type="button" :class="{ active: active === 'catalog' }"
      :aria-current="active === 'catalog' ? 'page' : undefined" title="目录" @click="router.push('/dashboards')">
      <IconLayoutDashboard :size="18" /><span>目录</span>
    </button>
    <button v-if="canManage" type="button" :class="{ active: active === 'settings' }"
      :aria-current="active === 'settings' ? 'page' : undefined" title="系统设置" @click="router.push('/admin/catalog')">
      <IconSettings :size="18" /><span>系统设置</span>
    </button>
  </nav>
</template>

<style scoped>
.section-navigation {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 9px;
  width: 100%
}

.section-navigation button {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  height: 60px;
  padding: 7px 4px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: #94a3b8;
  text-align: center;
  cursor: pointer;
  font: inherit;
  font-size: 14px;
  line-height: 1.2;
  transition: background .15s ease, border-color .15s ease, color .15s ease
}

.section-navigation button svg {
  color: #8190a5;
  transition: color .15s ease, transform .15s ease
}

.section-navigation button:hover {
  border-color: #2b3b51;
  background: #152031;
  color: #d9e5f5
}

.section-navigation button:hover svg {
  color: #a8c7ef;
  transform: translateY(-1px)
}

.section-navigation button.active {
  border-color: transparent;
  background: #0b0f17;
  color: #75c9e9;
  box-shadow: 0 4px 12px rgba(0, 0, 0, .18)
}

.section-navigation button.active span {
  font-weight: 700
}

.section-navigation button.active::after {
  content: '';
  position: absolute;
  top: 10px;
  bottom: 10px;
  left: 0;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: #68c7e9
}

.section-navigation button.active svg {
  color: #75c9e9
}

@media(max-width:900px) {
  .section-navigation button {
    height: 56px
  }

  .section-navigation button span {
    font-size: 11px
  }
}
</style>
