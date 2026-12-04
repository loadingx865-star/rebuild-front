<script setup lang="ts">
import IconCircleCheck from "@tabler/icons-vue/dist/esm/icons/IconCircleCheck.mjs";
import IconCircleX from "@tabler/icons-vue/dist/esm/icons/IconCircleX.mjs";
import IconAlertTriangle from "@tabler/icons-vue/dist/esm/icons/IconAlertTriangle.mjs";
import IconInfoCircle from "@tabler/icons-vue/dist/esm/icons/IconInfoCircle.mjs";
import IconX from "@tabler/icons-vue/dist/esm/icons/IconX.mjs";
import { useMessage } from "@/composables/useMessage";

const { messages, closeMessage } = useMessage();
const icons = {
  success: IconCircleCheck,
  error: IconCircleX,
  warning: IconAlertTriangle,
  info: IconInfoCircle,
};
</script>

<template>
  <Teleport to="body">
    <div class="app-message-container" aria-live="polite" aria-atomic="false">
      <TransitionGroup name="app-message" tag="div">
        <div
          v-for="item in messages"
          :key="item.id"
          class="app-message"
          :class="`is-${item.type}`"
          role="alert"
        >
          <component
            :is="icons[item.type]"
            class="app-message-icon"
            :size="20"
            aria-hidden="true"
          />
          <span class="app-message-text">{{ item.text }}</span>
          <button
            class="app-message-close"
            type="button"
            aria-label="关闭提示"
            @click.stop="closeMessage(item.id)"
          >
            <IconX :size="16" aria-hidden="true" />
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style>
.app-message-container {
  position: fixed;
  top: 20px;
  right: 0;
  left: 0;
  z-index: 11000;
  display: flex;
  justify-content: center;
  pointer-events: none;
  font-family:
    -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  color: #edf2f7;
}
.app-message-container > div {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
.app-message {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 260px;
  max-width: calc(100vw - 32px);
  max-width: min(560px, calc(100vw - 32px));
  padding: 13px 42px 13px 16px;
  box-sizing: border-box;
  border: 1px solid #344154;
  border-radius: 8px;
  background: #17202c;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.4);
  font-size: 14px;
  line-height: 1.5;
  pointer-events: auto;
  overflow: hidden;
}
.app-message-icon {
  flex-shrink: 0;
  margin-right: 10px;
}
.app-message-text {
  min-width: 0;
  overflow-wrap: break-word;
  overflow-wrap: anywhere;
}
.app-message-close {
  position: absolute;
  top: 50%;
  right: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #94a3b8;
  transform: translateY(-50%);
  cursor: pointer;
}
.app-message-close:hover,
.app-message-close:focus {
  background: #283344;
  color: #edf2f7;
}
.app-message.is-success {
  border-color: #315b4e;
}
.app-message.is-success .app-message-icon {
  color: #68d3a4;
}
.app-message.is-error {
  border-color: #70434d;
}
.app-message.is-error .app-message-icon {
  color: #fb777c;
}
.app-message.is-warning {
  border-color: #685537;
}
.app-message.is-warning .app-message-icon {
  color: #f4b55b;
}
.app-message.is-info {
  border-color: #365579;
}
.app-message.is-info .app-message-icon {
  color: #82b5ff;
}
.app-message-enter-active,
.app-message-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}
.app-message-enter-from,
.app-message-leave-to {
  opacity: 0;
  transform: translateY(-10px);
}
</style>
