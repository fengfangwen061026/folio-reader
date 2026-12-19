<script setup lang="ts">
import type { ProgressSummary } from '@shared/ipc'
import AppIcon from '@renderer/components/AppIcon.vue'

defineProps<{
  progress: ProgressSummary
  open: boolean
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  askQuestion: [question: string]
  resolveQuestion: [question: string]
  resetProgress: []
}>()
</script>

<template>
  <div class="progress-box">
    <button
      type="button"
      class="progress-strip"
      :aria-expanded="open"
      @click="emit('update:open', !open)"
    >
      <span class="p-start">
        <AppIcon name="bookmark" :size="13" class="p-icon" />
        <span class="p-label">起点</span>
        <span class="p-text" :class="{ empty: !progress.nextStart }">
          {{ progress.nextStart || '尚未开始' }}
        </span>
      </span>
      <span class="p-meta">
        <span v-if="progress.read.length" class="meta-pill">已读 {{ progress.read.length }}</span>
        <span v-if="progress.questions.length" class="meta-pill warn">疑问 {{ progress.questions.length }}</span>
        <AppIcon name="chevron-down" :size="13" class="caret" :class="{ open }" />
      </span>
    </button>

    <div v-if="open" class="progress-drawer">
      <div class="drawer-sec">
        <div class="drawer-label">
          <span>已读章节</span>
          <span class="drawer-count">{{ progress.read.length }}</span>
        </div>
        <div v-if="progress.read.length" class="read-tags">
          <span v-for="(sec, idx) in progress.read" :key="idx" class="read-tag">{{ sec }}</span>
        </div>
        <div v-else class="drawer-empty">暂无已读记录，发送「开始导读」后自动记录</div>
      </div>

      <div class="drawer-sec">
        <div class="drawer-label">
          <span>待跟进疑问</span>
          <span class="drawer-count">{{ progress.questions.length }}</span>
        </div>
        <div v-if="progress.questions.length" class="q-list">
          <div v-for="(q, idx) in progress.questions" :key="idx" class="q-item">
            <button
              type="button"
              class="q-text"
              title="点击向助手追问此疑问"
              @click="emit('askQuestion', q)"
            >
              {{ q }}
            </button>
            <button
              type="button"
              class="q-done"
              title="标记已解决"
              aria-label="标记已解决"
              @click="emit('resolveQuestion', q)"
            >
              <AppIcon name="check" :size="12" />
            </button>
          </div>
        </div>
        <div v-else class="drawer-empty">暂无未解决疑问</div>
      </div>

      <div
        v-if="progress.read.length || progress.questions.length || progress.nextStart"
        class="drawer-foot"
      >
        <button type="button" class="btn btn-ghost btn-sm reset-btn" @click="emit('resetProgress')">
          <AppIcon name="rotate" :size="12" />
          <span>重置导读进度</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.progress-box {
  border-bottom: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  flex-shrink: 0;
}

.progress-strip {
  width: 100%;
  border: none;
  background: transparent;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 14px;
  font-size: var(--text-xs);
  line-height: var(--leading-snug);
  color: var(--ink-secondary);
  cursor: pointer;
  text-align: left;
  transition: background 0.15s var(--ease-out);
}

.progress-strip:hover {
  background: var(--bg-hover);
}

.p-start {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.p-icon {
  color: var(--accent);
  flex-shrink: 0;
}

.p-label {
  color: var(--ink-muted);
  flex-shrink: 0;
}

.p-text {
  color: var(--ink-primary);
  font-weight: var(--weight-medium);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.p-text.empty {
  color: var(--ink-muted);
  font-weight: var(--weight-regular);
}

.p-meta {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.meta-pill {
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  font-variant-numeric: tabular-nums;
  color: var(--ink-secondary);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  padding: 1px 7px;
  border-radius: 999px;
  line-height: var(--leading-snug);
}

.meta-pill.warn {
  color: var(--amber);
  background: var(--amber-soft);
  border-color: var(--amber-border);
}

.caret {
  color: var(--ink-muted);
  transition: transform 0.18s var(--ease-out);
}

.caret.open {
  transform: rotate(180deg);
}

.progress-drawer {
  padding: 12px 14px;
  border-top: 1px solid var(--border-subtle);
  background: var(--bg-elevated);
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: 240px;
  overflow-y: auto;
  animation: fade-slide-up 0.16s var(--ease-out);
}

.drawer-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  letter-spacing: var(--tracking-wide);
  color: var(--ink-muted);
  margin-bottom: 6px;
}

.drawer-count {
  font-variant-numeric: tabular-nums;
  color: var(--ink-faint);
}

.drawer-empty {
  font-size: var(--text-xs);
  color: var(--ink-faint);
  line-height: var(--leading-normal);
}

.read-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.read-tag {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  color: var(--accent-ink);
  background: var(--accent-soft);
  border-radius: 999px;
  padding: 2px 9px;
  line-height: var(--leading-snug);
}

.q-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.q-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  background: var(--amber-soft);
  border: 1px solid var(--amber-border);
  border-radius: var(--radius-sm);
  padding: 6px 8px;
}

.q-text {
  flex: 1;
  min-width: 0;
  border: none;
  background: none;
  text-align: left;
  font-size: var(--text-xs);
  color: var(--ink-primary);
  cursor: pointer;
  line-height: var(--leading-normal);
  transition: color 0.14s var(--ease-out);
}

.q-text:hover {
  color: var(--amber);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.q-done {
  width: 22px;
  height: 22px;
  border: 1px solid var(--sage-border);
  background: var(--bg-elevated);
  color: var(--sage);
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.14s var(--ease-out), border-color 0.14s var(--ease-out);
}

.q-done:hover {
  background: var(--sage-soft);
  border-color: var(--sage);
}

.drawer-foot {
  display: flex;
  justify-content: flex-end;
  padding-top: 4px;
  border-top: 1px solid var(--border-subtle);
}

.reset-btn {
  color: var(--danger);
  font-size: var(--text-xs);
  padding: 3px 8px;
}

.reset-btn:hover {
  background: var(--danger-soft);
  color: var(--danger);
}
</style>
