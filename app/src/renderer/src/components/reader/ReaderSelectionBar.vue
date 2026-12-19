<script setup lang="ts">
import AppIcon from '@renderer/components/AppIcon.vue'

defineProps<{
  show: boolean
  x: number
  y: number
  below: boolean
  singleWord: string
}>()

const emit = defineEmits<{
  ask: []
  lookup: []
}>()
</script>

<template>
  <Teleport to="body">
    <div
      v-if="show"
      class="selection-bar"
      :class="{ below }"
      :style="{ left: x + 'px', top: y + 'px' }"
      role="toolbar"
      aria-label="划词快捷操作"
      @mousedown.prevent.stop
      @click.stop
    >
      <div class="selection-bar-inner">
        <button type="button" class="sel-btn sel-btn-ask" @click="emit('ask')">
          <AppIcon name="sparkle" :size="13" class="sel-icon" />
          <span>问 AI</span>
        </button>
        <template v-if="singleWord">
          <span class="sel-divider" aria-hidden="true" />
          <button type="button" class="sel-btn sel-btn-lookup" @click="emit('lookup')">
            <AppIcon name="search" :size="13" class="sel-icon" />
            <span>查词</span>
          </button>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.selection-bar {
  position: fixed;
  z-index: 105;
  transform: translate(-50%, -100%);
}

.selection-bar.below {
  transform: translate(-50%, 0);
}

.selection-bar-inner {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 4px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  animation: fade-slide-up 0.14s var(--ease-out);
}

.selection-bar.below .selection-bar-inner {
  animation-name: sel-slide-down;
}

@keyframes sel-slide-down {
  from {
    opacity: 0;
    transform: translateY(-5px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.sel-divider {
  width: 1px;
  height: 15px;
  margin: 0 2px;
  background: var(--border-subtle);
  flex-shrink: 0;
}

.sel-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 11px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-primary);
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  line-height: var(--leading-tight);
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.14s var(--ease-out), color 0.14s var(--ease-out);
}

.sel-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--accent-ring);
}

.sel-btn-ask {
  color: var(--accent-ink);
  font-weight: var(--weight-semibold);
}

.sel-btn-ask .sel-icon {
  color: var(--accent);
}

.sel-btn-ask:hover {
  background: var(--accent-soft);
}

.sel-btn-ask:active {
  background: var(--accent-soft-strong);
}

.sel-btn-lookup {
  color: var(--ink-primary);
}

.sel-btn-lookup .sel-icon {
  color: var(--ink-secondary);
}

.sel-btn-lookup:hover {
  background: var(--bg-hover);
}

.sel-btn-lookup:hover .sel-icon {
  color: var(--ink-primary);
}
</style>
