<script setup lang="ts">
import AppIcon from '@renderer/components/AppIcon.vue'

export interface ReaderTextToken {
  text: string
  isWord: boolean
  normalized: string
}

defineProps<{
  tokens: ReaderTextToken[]
  savedWords: Set<string>
  folderPath: string
}>()

const emit = defineEmits<{
  wordClick: [payload: { token: ReaderTextToken; event: MouseEvent }]
  askPara: []
  close: []
}>()
</script>

<template>
  <div class="pdf-word-bar" @click.stop>
    <div class="pdf-word-head">
      <span class="pdf-word-title">
        <AppIcon name="search" :size="13" />
        <span>选段取词</span>
        <small>点击单词语境查词，拖选短语可问 AI</small>
      </span>
      <span v-if="folderPath" class="pdf-word-folder">
        <AppIcon name="folder" :size="11" />
        <span>{{ folderPath }}</span>
      </span>
      <button
        type="button"
        class="btn btn-subtle btn-sm pdf-word-ask"
        title="引用本段内容打开 AI 悬浮窗"
        @click="emit('askPara')"
      >
        <AppIcon name="sparkle" :size="12" />
        <span>问 AI（本段）</span>
      </button>
      <button class="btn btn-ghost btn-icon pdf-word-close" title="收起选段取词条" @click="emit('close')">
        <AppIcon name="close" :size="14" />
      </button>
    </div>
    <div class="pdf-word-text" lang="en">
      <template v-for="(tok, idx) in tokens" :key="idx">
        <span
          v-if="tok.isWord"
          role="button"
          tabindex="0"
          class="pdf-word-token"
          :class="{ saved: savedWords.has(tok.normalized) }"
          @click.stop="emit('wordClick', { token: tok, event: $event })"
          @keydown.enter.prevent="emit('wordClick', { token: tok, event: $event as unknown as MouseEvent })"
        >
          {{ tok.text }}
        </span>
        <span v-else>{{ tok.text }}</span>
      </template>
    </div>
  </div>
</template>

<style scoped>
.pdf-word-bar {
  flex-shrink: 0;
  background: var(--bg-elevated);
  border-top: 1px solid var(--border-default);
  padding: 10px 20px 14px;
  box-shadow: 0 -8px 26px rgba(0, 0, 0, 0.07);
}

.pdf-word-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.pdf-word-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  color: var(--ink-secondary);
}

.pdf-word-title small {
  font-size: var(--text-xs);
  font-weight: var(--weight-regular);
  color: var(--ink-muted);
}

.pdf-word-folder {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--accent-ink);
  background: var(--accent-soft);
  border-radius: 999px;
  padding: 2px 9px;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
}

.pdf-word-ask,
.pdf-word-ask:hover:not(:disabled) {
  border-color: var(--accent-ring);
}

.pdf-word-ask {
  margin-left: auto;
}

.pdf-word-head .pdf-word-close {
  margin-left: 0;
}

.pdf-word-text {
  max-height: 88px;
  overflow-y: auto;
  font-family: var(--font-en-serif);
  font-size: var(--text-lg);
  line-height: var(--reader-en-leading);
  color: var(--ink-primary);
}

.pdf-word-token {
  border: none;
  background: transparent;
  font: inherit;
  color: inherit;
  padding: 1px 3px;
  border-radius: 5px;
  cursor: pointer;
  transition: background 0.14s, color 0.14s;
}

.pdf-word-token:hover {
  background: var(--accent-soft-strong);
  color: var(--accent-ink);
}

.pdf-word-token.saved {
  background: var(--sage-soft);
  color: var(--sage);
  text-decoration: underline dotted var(--sage);
  text-underline-offset: 3px;
}
</style>
