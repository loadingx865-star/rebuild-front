<script setup lang="ts">
import { useRouter } from 'vue-router'
import { IconChevronRight, IconList, IconLock, IconSettings, IconUser } from '@tabler/icons-vue'
import AppHeader from '@/components/common/AppHeader.vue'
import SectionNavigation from '@/components/common/SectionNavigation.vue'
defineProps<{ active: string; title: string; description: string }>()
const router = useRouter()
const nav = [{ id: 'catalog', title: '目录管理', icon: IconList }, { id: 'users', title: '用户管理', icon: IconUser }, { id: 'permissions', title: '权限管理', icon: IconLock }, { id: 'system', title: '系统管理', icon: IconSettings }]
</script>
<template>
    <div class="admin-app">
        <AppHeader />
        <div class="admin-layout">
            <aside class="admin-primary-nav">
                <SectionNavigation active="settings" />
            </aside>
            <aside class="admin-nav">
                <nav><button
v-for="item in nav" :key="item.id" :class="{ active: active === item.id }"
                        @click="router.push(`/admin/${item.id}`)">
                        <component :is="item.icon" :size="17" /><span>{{ item.title }}</span>
                        <IconChevronRight class="nav-chevron" :size="14" />
                    </button></nav>
            </aside>
            <main class="admin-content" :class="{ 'admin-content-contained': active === 'users' || active === 'catalog' || active === 'permissions' || active === 'system' }">
                <div class="admin-page-header">
                    <h1>{{ title }}</h1>
                </div>
                <slot />
            </main>
        </div>
    </div>
</template>

<style scoped>
.admin-content-contained { display: flex; flex-direction: column; overflow: hidden; }
.admin-content-contained > .admin-page-header { flex: none; }
</style>
