<script setup lang="ts">
import type { Wordbook } from '@shared/types'
import { ALL_WORDBOOK_ID } from '@shared/types'
import AppIcon from '@renderer/components/AppIcon.vue'

defineProps<{
  activeWordbookId: string
  totalWordsCount: number
  wordbooks: Wordbook[]
  bookWordCount: (book: Wordbook) => number
  bookScopeLabel: (book: Wordbook) => string
}>()

const emit = defineEmits<{
  select: [id: string]
  create: []
  edit: [book: Wordbook]
  delete: [book: Wordbook]
}>()
</script>

<template>
  <aside class="wordbooks-sidebar">
    <div class="sidebar-head">
      <span class="sidebar-label">词汇分册</span>
      <button class="btn btn-ghost btn-sm sidebar-add-btn" @click="emit('create')">
        <AppIcon name="plus" :size="13" />
        <span>新建</span>
      </button>
    </div>

    <div class="book-list">
      <div
        class="book-item"
        :class="{ active: activeWordbookId === ALL_WORDBOOK_ID }"
        @click="emit('select', ALL_WORDBOOK_ID)"
      >
        <div class="book-row">
          <span class="book-icon"><AppIcon name="layers" :size="15" /></span>
          <span class="book-name">全部单词</span>
          <span class="cnt">{{ totalWordsCount }}</span>
        </div>
        <div class="book-sub">汇总全部目录与手动录入</div>
      </div>

      <div class="book-section-label">
        按文件夹划分 · {{ wordbooks.length }}
      </div>

      <div
        v-for="wb in wordbooks"
        :key="wb.id"
        class="book-item"
        :class="{ active: activeWordbookId === wb.id }"
        @click="emit('select', wb.id)"
      >
        <div class="book-row">
          <span class="book-icon"><AppIcon name="vocab" :size="15" /></span>
          <span class="book-name" :title="wb.name">{{ wb.name }}</span>
          <span class="cnt">{{ bookWordCount(wb) }}</span>
          <span class="book-ops">
            <button type="button" title="编辑单词本与文件夹范围" @click.stop="emit('edit', wb)">
              <AppIcon name="edit" :size="12" />
            </button>
            <button type="button" title="删除单词本" @click.stop="emit('delete', wb)">
              <AppIcon name="trash" :size="12" />
            </button>
          </span>
        </div>
        <div class="book-sub" :title="bookScopeLabel(wb)">{{ bookScopeLabel(wb) }}</div>
      </div>

      <div v-if="wordbooks.length === 0" class="book-empty">
        <p>按文件夹创建独立单词本，自动收录所选文件夹及全部子目录中的生词。</p>
        <button class="btn btn-subtle btn-sm" @click="emit('create')">
          <AppIcon name="plus" :size="12" />
          <span>创建第一个单词本</span>
        </button>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.wordbooks-sidebar {
  width: 236px;
  flex-shrink: 0;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.sidebar-head {
  height: 62px;
  padding: 0 14px 0 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
}

.sidebar-label {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  letter-spacing: var(--tracking-wider);
  text-transform: uppercase;
  color: var(--ink-muted);
}

.sidebar-add-btn {
  padding: 4px 8px;
  font-size: var(--text-xs);
  color: var(--ink-secondary);
}

.book-list {
  flex: 1;
  overflow-y: auto;
  padding: 2px 10px 16px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.book-section-label {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  letter-spacing: var(--tracking-wide);
  color: var(--ink-faint);
  padding: 14px 10px 6px;
}

.book-item {
  padding: 10px 11px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  color: var(--ink-secondary);
  border: 1px solid transparent;
  user-select: none;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}

.book-item:hover {
  background: var(--bg-hover);
  color: var(--ink-primary);
}

.book-item.active {
  background: var(--bg-elevated);
  color: var(--ink-primary);
  border-color: var(--border-subtle);
  box-shadow: var(--shadow-xs);
}

.book-item.active .book-icon {
  color: var(--accent);
}

.book-item.active .book-name {
  font-weight: var(--weight-semibold);
}

.book-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.book-icon {
  display: inline-flex;
  color: var(--ink-muted);
  flex-shrink: 0;
}

.book-name {
  flex: 1;
  min-width: 0;
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  line-height: var(--leading-snug);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.book-item .cnt {
  margin-left: auto;
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
  font-weight: var(--weight-medium);
  flex-shrink: 0;
}

.book-item.active .cnt {
  color: var(--accent-ink);
}

.book-sub {
  margin-top: 4px;
  padding-left: 23px;
  font-size: var(--text-xs);
  line-height: var(--leading-snug);
  color: var(--ink-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.book-ops {
  display: none;
  margin-left: auto;
  gap: 2px;
  flex-shrink: 0;
}

.book-item:hover .book-ops,
.book-item:focus-within .book-ops {
  display: inline-flex;
}

.book-item:hover .cnt:has(+ .book-ops),
.book-item:focus-within .cnt:has(+ .book-ops) {
  display: none;
}

.book-ops button {
  border: none;
  background: transparent;
  cursor: pointer;
  color: var(--ink-muted);
  width: 22px;
  height: 22px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.book-ops button:hover {
  background: var(--bg-hover);
  color: var(--ink-primary);
}

.book-empty {
  margin: 8px 4px;
  padding: 16px 14px;
  border: 1px dashed var(--border-default);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  text-align: center;
  font-size: var(--text-xs);
  color: var(--ink-muted);
  line-height: var(--leading-relaxed);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
</style>
