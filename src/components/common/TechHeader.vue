<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    height?: string
    backgroundImage?: string
    sideWidth?: string
    rightWidth?: string
    maxWidth?: string
    showBrand?: boolean
    /** Header title rendered by the shared component, matching production-dashboard. */
    techTitle: string
    leftSlotPosition?: 'left' | 'right'
    /** Use the visual contract established by the steel-status dashboard. */
    referenceContract?: boolean
  }>(),
  {
    height: '70px',
    backgroundImage: `${import.meta.env.BASE_URL}header-bg.png`,
    sideWidth: '320px',
    rightWidth: '',
    maxWidth: '100%',
    showBrand: true,
    leftSlotPosition: 'right',
    referenceContract: false,
  },
)

const resolvedBackgroundImage = computed(() => {
  if (props.backgroundImage === 'none' || props.backgroundImage === '') {
    return 'none'
  }
  return `url(${props.backgroundImage})`
})

const isPlain = computed(() => props.backgroundImage === 'none' || props.backgroundImage === '')

const headerStyle = computed(() => ({
  height: props.height,
  '--tech-header-side-width': props.sideWidth,
  '--tech-header-right-width': props.rightWidth || props.sideWidth,
  '--tech-header-max-width': props.maxWidth,
  '--tech-header-plain': isPlain.value ? '1' : '0',
  backgroundImage: resolvedBackgroundImage.value,
  backgroundSize: '100% 100%',
  backgroundPosition: 'center',
  backgroundRepeat: 'no-repeat',
}))
</script>

<template>
  <div class="tech-header-wrapper"
    :class="{ plain: isPlain, 'with-background': !isPlain, 'header-reference-contract': referenceContract }"
    :style="headerStyle">
    <!-- <div class="header-overlay"></div> -->
    <div class="header-left">
      <img v-if="showBrand" class="tech-header-brand" src="/brand-mark.svg" alt="MANUFACTURING OPS" />
      <div v-if="leftSlotPosition === 'left' && $slots.left" class="tech-header-left-slot">
        <slot name="left" />
      </div>
    </div>
    <div class="header-center">
      <slot name="title-leading" />
      <div class="header-title-v1">
        <span>{{ techTitle }}</span>
      </div>
      <slot name="title-trailing" />
    </div>
    <div class="header-right">
      <div v-if="leftSlotPosition === 'right' && $slots.left" class="tech-header-right-slot">
        <slot name="left" />
      </div>
      <slot name="right" />
    </div>
  </div>
</template>

<style scoped>
.tech-header-wrapper {
  width: 100%;
  max-width: var(--tech-header-max-width);
  position: relative;
  background-color: transparent;
  border-bottom: 1px solid var(--header-border-color, rgba(24, 144, 255, 0.35));
  box-shadow: var(--header-shadow, 0 2px 20px rgba(0, 0, 0, 0.5));
  overflow: hidden;
  transition:
    border-color 180ms ease,
    background-color 180ms ease;
}

.tech-header-wrapper::before {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 0;
  background: linear-gradient(90deg, rgba(1, 10, 22, 0.62), rgba(1, 10, 22, 0.12) 50%, rgba(1, 10, 22, 0.62));
  content: '';
  pointer-events: none;
}

.tech-header-wrapper::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 2px;
  background: linear-gradient(90deg,
      transparent 0%,
      var(--header-accent-color, rgba(24, 144, 255, 0.7)) 20%,
      var(--header-accent-color, rgba(24, 144, 255, 0.7)) 80%,
      transparent 100%);
  box-shadow: 0 0 15px var(--header-accent-shadow, rgba(24, 144, 255, 0.5));
}

.tech-header-wrapper.plain {
  box-shadow: none;
}

.tech-header-wrapper.plain::after,
.tech-header-wrapper.plain .header-overlay {
  display: none;
}

.header-overlay {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.22) 0%, rgba(0, 0, 0, 0.08) 100%);
  pointer-events: none;
  z-index: 0;
}

.header-left,
.header-center,
.header-right {
  position: absolute;
  top: 0;
  bottom: 0;
  min-width: 0;
  overflow: visible;
}

.header-left {
  left: 0;
  width: max(var(--tech-header-side-width), 610px);
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 20px;
  z-index: 2;
}

.tech-header-brand {
  /* #7：尺寸取自 `src/styles/tech-theme.css` 的全局 LOGO 令牌（全仓唯一真值）。
     历史上这里是 130×26、并在 reference-contract 下改为 160×32，
     结果是未挂 reference-contract 的看板 LOGO 偏小 —— 现已统一。 */
  width: var(--brand-logo-width, 192px);
  height: var(--brand-logo-height, 38.4px);
  flex: 0 0 auto;
  object-fit: contain;
  object-position: left center;
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.5));
  transform: translateY(10%);
}

.tech-header-brand-title {
  flex: 0 0 auto;
  min-width: 0;
  padding-left: 8px;
  border-left: 1px solid rgba(123, 178, 220, 0.35);
  color: #e8f2fc;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: 0.04em;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}

/* The steel-status dashboard is the approved visual reference. This remains
   opt-in because each board owns its header geometry (height and side slots). */
/* .tech-header-wrapper.header-reference-contract .tech-header-brand {
  width: 330px;
  height: 66px;
} */

.tech-header-left-slot {
  display: flex;
  flex: 0 1 auto;
  min-width: 0;
  align-items: center;
}

.header-center {
  left: 50%;
  transform: translateX(-50%);
  width: min(36%, 820px);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  z-index: 1;
  text-align: center;
}

.header-right {
  right: 0;
  width: var(--tech-header-right-width);
  display: flex;
  align-items: center;
  gap: 10px;
  justify-content: flex-end;
  padding: 0 20px;
  z-index: 2;
}

.tech-header-right-slot {
  display: flex;
  min-width: 0;
  flex: 0 1 auto;
  align-items: center;
  overflow: visible;
}

.header-right :slotted(*) {
  min-width: 0;
  flex: 0 1 auto;
}

.header-right :deep(.update-time),
.header-right :deep(.current-time) {
  flex: 0 0 auto;
  overflow: visible;
  text-overflow: clip;
  /* transform: translateY(12%); */
}

.header-title-v1 {
  color: #fff;
  font-size: 40px;
  font-weight: 700;
  letter-spacing: 6px;
  line-height: 1;
  white-space: nowrap;
  text-shadow: 0 0 20px #148cff;
  padding: 10px;
  transform: translateY(-10%);
  /* color: transparent;
  background: linear-gradient(180deg, #ddfcff 0%, #ddfcff 30%, #4defff 70%, #ddfcff 100%);
  background-clip: text;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent; */
}

.tech-header-wrapper.header-reference-contract .header-right {
  color: #d4e3f2;
  font-size: 16px;
  line-height: 1.35;
}

:deep(.header-info),
:deep(.update-time),
:deep(.current-time),
:deep(.dt-exception) {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Industrial v2 keeps the existing slot geometry while quieting the old
   glow-heavy header treatment. The parent selector makes this opt-in and
   leaves the SMT achievement header's legacy presentation untouched. */
:global([data-ui-version='industrial-v2'] .tech-header-wrapper) {
  background-color: rgba(3, 13, 25, 0.72);
  border-bottom-color: var(--ui-card-border, rgba(20, 143, 225, 0.68));
  box-shadow:
    inset 0 -1px 0 rgba(124, 225, 255, 0.11),
    0 5px 16px rgba(0, 116, 201, 0.1);
}

:global([data-ui-version='industrial-v2'] .tech-header-wrapper::after) {
  right: 28px;
  left: 28px;
  height: 1px;
  background: linear-gradient(90deg,
      transparent 0%,
      rgba(50, 220, 255, 0.98) 18%,
      rgba(50, 220, 255, 0.32) 62%,
      transparent 100%);
  box-shadow: 0 0 10px rgba(0, 190, 255, 0.22);
}

:global([data-ui-version='industrial-v2'] .tech-header-wrapper.plain::after),
:global([data-ui-version='industrial-v2'] .tech-header-wrapper.plain .header-overlay) {
  display: block;
}

:global([data-ui-version='industrial-v2'] .tech-header-wrapper .header-overlay) {
  background: linear-gradient(180deg, rgba(5, 22, 43, 0.16), rgba(2, 10, 21, 0.18));
}

/* :global([data-ui-version='industrial-v2'] :is(a, button, [tabindex])):focus-visible {
  outline: 2px solid var(--ui-focus-ring, rgba(75, 220, 255, 0.96));
  outline-offset: 3px;
  box-shadow: 0 0 0 4px rgba(44, 205, 255, 0.12);
} */

@media (prefers-reduced-motion: reduce) {
  .tech-header-wrapper {
    transition: none;
  }

  .tech-header-wrapper::before,
  .tech-header-wrapper::after {
    box-shadow: none;
  }
}
</style>
