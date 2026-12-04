<script setup lang="ts">
import AdminFrame from './admin/AdminFrame.vue'
import AdminCatalog from './admin/AdminCatalog.vue'
import './admin/admin.css'
</script>

<template>
    <AdminFrame active="catalog" title="目录管理" description="维护看板目录结构，并管理各目录下的看板：目录可新增 / 修改 / 删除与排序，看板可调整名称、排序、上线状态与归属。">
        <AdminCatalog />
    </AdminFrame>
</template>
