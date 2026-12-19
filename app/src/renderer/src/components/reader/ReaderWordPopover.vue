<script setup lang="ts">
import AppIcon from '@renderer/components/AppIcon.vue'

export interface WordPopoverState {
  show: boolean
  loading: boolean
  failed: boolean
  x: number
  y: number
  word: string
  wordId: string
  phon: string
  pos: string
  def: string
  eg: string
  source: string
  ctx: string
  term: string
  booksHint: string
  inBook: boolean
}

defineProps<{
  pop: WordPopoverState
}>()

const emit = defineEmits<{
  close: []
  undo: []
  manualAdd: []
  ask: []
}>()
</script>

<template>
  <Teleport to="body">
    <div
      v-if="pop.show"
      class="word-pop"
      :style="{ left: pop.x + 'px', top: pop.y + 'px' }"
      role="dialog"
      :aria-label="pop.word ? `单词释义：${pop.word}` : '单词释义'"
      @click.stop
    >
      <div class="w-header">
        <div class="w-title-block">
          <div class="w-head-row">
            <span class="w-word" lang="en">{{ pop.word }}</span>
            <span v-if="pop.pos && !pop.phon" class="w-pos">{{ pop.pos }}</span>
          </div>
          <div v-if="pop.phon" class="w-subline">
            <span v-if="pop.pos" class="w-pos">{{ pop.pos }}</span>
            <span class="w-phon">{{ pop.phon }}</span>
          </div>
        </div>
        <button
          type="button"
          class="btn btn-ghost btn-icon w-close"
          title="关闭 (Esc)"
          aria-label="关闭"
          @click="emit('close')"
        >
          <AppIcon name="close" :size="14" />
        </button>
      </div>

      <div class="w-body">
        <div v-if="pop.ctx || (!pop.loading && pop.source)" class="w-meta-row">
          <span v-if="pop.ctx" class="w-ctx" :title="pop.ctx">
            <AppIcon name="compass" :size="11" class="w-ctx-icon" />
            <span class="w-ctx-text">{{ pop.ctx }}</span>
          </span>
          <span v-if="!pop.loading && pop.source" class="w-source" :title="pop.source">
            {{ pop.source }}
          </span>
        </div>

        <div v-if="pop.term" class="w-term">
          <AppIcon name="bookmark" :size="12" class="w-term-icon" />
          <span>{{ pop.term }}</span>
        </div>

        <div v-if="pop.loading" class="w-loading">
          <span class="w-spinner" aria-hidden="true" />
          <span>结合文档定位生成语境释义…</span>
        </div>

        <template v-else>
          <div v-if="pop.def" class="w-def" :class="{ failed: pop.failed }">
            <AppIcon v-if="pop.failed" name="alert" :size="14" class="w-def-alert" />
            <span>{{ pop.def }}</span>
          </div>

          <blockquote v-if="pop.eg" class="w-eg" lang="en">“{{ pop.eg }}”</blockquote>

          <div v-if="pop.booksHint" class="w-books">
            <AppIcon name="folder" :size="12" class="w-books-icon" />
            <span>{{ pop.booksHint }}</span>
          </div>
        </template>
      </div>

      <div class="w-footer">
        <div class="w-status">
          <template v-if="pop.loading">
            <span class="w-status-muted">{{ pop.inBook ? '正在补全释义…' : '查询后自动收录' }}</span>
          </template>
          <template v-else-if="pop.inBook">
            <span class="w-added">
              <AppIcon name="check-circle" :size="13" />
              <span>已收录至单词本</span>
            </span>
          </template>
          <template v-else-if="pop.failed">
            <button
              type="button"
              class="btn btn-sm w-manual-btn"
              title="仍加入单词本（稍后补释义）"
              @click="emit('manualAdd')"
            >
              <AppIcon name="plus" :size="12" />
              <span>仍加入单词本</span>
            </button>
          </template>
        </div>

        <div class="w-action-group">
          <button
            v-if="!pop.loading && pop.inBook"
            type="button"
            class="btn btn-ghost btn-sm w-undo-btn"
            @click="emit('undo')"
          >
            撤销收录
          </button>
          <button type="button" class="btn btn-subtle btn-sm w-ask-btn" @click="emit('ask')">
            <AppIcon name="sparkle" :size="12" />
            <span>问 AI</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.word-pop {
  position: fixed;
  z-index: 220;
  width: 352px;
  max-width: calc(100vw - 24px);
  max-height: calc(100vh - 24px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-elevated);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  border: 1px solid var(--border-default);
  font-size: var(--text-sm);
  color: var(--ink-primary);
  animation: fade-slide-up 0.16s var(--ease-out);
}

.w-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 12px 12px 18px;
  border-bottom: 1px solid var(--border-subtle);
  flex-shrink: 0;
}

.w-title-block {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.w-head-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.w-word {
  font-family: var(--font-en-serif);
  font-size: var(--text-2xl);
  font-weight: var(--weight-bold);
  line-height: var(--leading-tight);
  letter-spacing: var(--tracking-snug);
  color: var(--ink-primary);
  overflow-wrap: anywhere;
}

.w-subline {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  min-width: 0;
}

.w-pos {
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  line-height: var(--leading-snug);
  letter-spacing: var(--tracking-wide);
  color: var(--accent-ink);
  background: var(--accent-soft);
  border-radius: 5px;
  padding: 1px 6px;
  flex-shrink: 0;
}

.w-phon {
  font-family: var(--font-phonetic);
  color: var(--ink-muted);
  font-size: var(--text-xs);
  line-height: var(--leading-snug);
  overflow-wrap: anywhere;
}

.w-close {
  flex-shrink: 0;
  margin-top: -2px;
  color: var(--ink-muted);
}

.w-body {
  padding: 13px 18px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow-y: auto;
  min-height: 0;
}

.w-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.w-ctx {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 100%;
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  line-height: var(--leading-snug);
  color: var(--accent-ink);
  background: var(--accent-soft);
  border-radius: 999px;
  padding: 2px 9px;
}

.w-ctx-icon {
  flex-shrink: 0;
}

.w-ctx-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.w-source {
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  letter-spacing: var(--tracking-wide);
  color: var(--ink-faint);
  white-space: nowrap;
  flex-shrink: 0;
}

.w-term {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  background: var(--sage-soft);
  border: 1px solid var(--sage-border);
  font-size: var(--text-xs);
  color: var(--sage);
  line-height: var(--leading-normal);
}

.w-term-icon {
  margin-top: 2px;
  flex-shrink: 0;
}

.w-loading {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  font-size: var(--text-xs);
  line-height: var(--leading-snug);
  color: var(--ink-secondary);
}

.w-spinner {
  width: 13px;
  height: 13px;
  border: 2px solid var(--accent-soft-strong);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 0.75s linear infinite;
  flex-shrink: 0;
}

.w-def {
  font-size: var(--text-base);
  line-height: var(--leading-relaxed);
  color: var(--ink-primary);
  word-break: break-word;
}

.w-def.failed {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 9px 11px;
  border-radius: var(--radius-sm);
  background: var(--danger-soft);
  border: 1px solid var(--danger-border);
  color: var(--danger);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
}

.w-def-alert {
  margin-top: 2px;
  flex-shrink: 0;
}

.w-eg {
  padding: 8px 12px;
  background: var(--bg-subtle);
  border-left: 2.5px solid var(--border-strong);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  font-family: var(--font-en-serif);
  color: var(--ink-secondary);
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  font-style: italic;
  max-height: 96px;
  overflow-y: auto;
  word-break: break-word;
}

.w-books {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: var(--text-xs);
  color: var(--ink-muted);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  padding: 6px 9px;
  line-height: var(--leading-snug);
}

.w-books-icon {
  margin-top: 2px;
  flex-shrink: 0;
  color: var(--ink-faint);
}

.w-footer {
  padding: 10px 14px 10px 18px;
  background: var(--bg-subtle);
  border-top: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}

.w-status {
  display: flex;
  align-items: center;
  min-width: 0;
}

.w-status-muted {
  font-size: var(--text-xs);
  color: var(--ink-muted);
  white-space: nowrap;
}

.w-added {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--sage);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  white-space: nowrap;
}

.w-action-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  flex-shrink: 0;
}

.w-manual-btn,
.w-undo-btn,
.w-ask-btn {
  height: 28px;
  padding: 0 10px;
}

.w-undo-btn {
  padding: 0 8px;
  color: var(--ink-muted);
}

.w-undo-btn:hover:not(:disabled) {
  color: var(--danger);
  background: var(--danger-soft);
}

.w-ask-btn,
.w-ask-btn:hover:not(:disabled) {
  border-color: var(--accent-ring);
}
</style>
