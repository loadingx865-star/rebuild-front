<script setup lang="ts">
defineProps<{
  title: string
  id?: string
}>()
</script>

<template>
  <div class="dashboard-small-title">
    <span class="dashboard-small-title__segment dashboard-small-title__segment--left" aria-hidden="true" />
    <span class="dashboard-small-title__segment dashboard-small-title__segment--middle" aria-hidden="true" />
    <span class="dashboard-small-title__segment dashboard-small-title__segment--right" aria-hidden="true" />
    <h2 :id="id">{{ title }}</h2>
  </div>
</template>

<style scoped>
.dashboard-small-title {
  display: flex;
  flex: 0 0 56px;
  align-items: center;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  height: 56px;
  padding: 0 14px 0 66px;
  position: relative;
  overflow: hidden;
  color: #fff;
  margin-bottom:10px;
}

.dashboard-small-title__segment {
  position: absolute;
  top: 0;
  height: 56px;
  background-repeat: no-repeat;
  pointer-events: none;
  background-size: auto 56px;
}

.dashboard-small-title__segment--left {
  left: 0;
  width: 254px;
  background-image: url('../../assets/images/common/smalltitle-bg-left.png');
  background-size: 254px 56px;
}

.dashboard-small-title__segment--middle {
  left: 254px;
  right: 190px;
  min-width: 0;
  background-image: url('../../assets/images/common/smalltitle-bg-middle.png');
  background-size: 100% 56px;
}

.dashboard-small-title__segment--right {
  right: 0;
  width: 190px;
  background-image: url('../../assets/images/common/smalltitle-bg-right.png');
  background-size: 210px 56px;
}

.dashboard-small-title h2 {
  position: relative;
  z-index: 1;
  flex: 0 0 auto;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  align-self: center;
  color: #fff;
  text-shadow:
    0 1px 1px rgba(0, 0, 0, 0.75),
    0 0 2px rgba(66, 216, 255, 0.85);
  font-family: YouSheBiaoTiHei, 'Microsoft YaHei', sans-serif;
  font-size: 28px;
  font-weight: 400;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
