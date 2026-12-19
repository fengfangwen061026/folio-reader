<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { WordItem, Wordbook } from '@shared/types'
import { type FlatFolderItem, formatWordTime } from '@shared/wordbooks'
import AppIcon from '@renderer/components/AppIcon.vue'

interface FolderFilterOption extends FlatFolderItem {
  relDepth: number
}

const props = defineProps<{
  query: string
  folderFilter: string
  sourceFilter: string
  knownFilter: 'all' | 'known' | 'unknown'
  folderFilterOptions: FolderFilterOption[]
  sources: string[]
  hasActiveFilters: boolean
  filteredWords: WordItem[]
  totalActiveCount: number
  activeWordbook: Wordbook | null
  hasCurrentDoc: boolean
  enrichingIds: Set<string>
  wordFolderPath: (word: WordItem) => string
}>()

const emit = defineEmits<{
  'update:query': [value: string]
  'update:folderFilter': [value: string]
  'update:sourceFilter': [value: string]
  'update:knownFilter': [value: 'all' | 'known' | 'unknown']
  resetFilters: []
  toggleKnown: [item: WordItem]
  enrich: [item: WordItem]
  edit: [item: WordItem]
  remove: [id: string]
  addWord: []
  goRead: []
}>()

const listRef = ref<HTMLElement | null>(null)
const expandedIds = ref<Set<string>>(new Set())
const overflowIds = ref<Set<string>>(new Set())

const defEls = new Map<string, HTMLElement>()
const egEls = new Map<string, HTMLElement>()

let resizeObserver: ResizeObserver | null = null
let measureRafId = 0

function setDefEl(id: string, el: unknown): void {
  if (el instanceof HTMLElement) defEls.set(id, el)
  else defEls.delete(id)
}

function setEgEl(id: string, el: unknown): void {
  if (el instanceof HTMLElement) egEls.set(id, el)
  else egEls.delete(id)
}

function isExpanded(id: string): boolean {
  return expandedIds.value.has(id)
}

function shouldShowToggle(id: string): boolean {
  return expandedIds.value.has(id) || overflowIds.value.has(id)
}

function toggleExpand(id: string): void {
  const next = new Set(expandedIds.value)
  const collapsing = next.has(id)
  if (collapsing) next.delete(id)
  else next.add(id)
  expandedIds.value = next
  if (collapsing) {
    scheduleMeasure()
  }
}

function measureOverflow(): void {
  const next = new Set<string>()
  for (const w of props.filteredWords) {
    if (expandedIds.value.has(w.id)) {
      if (overflowIds.value.has(w.id)) next.add(w.id)
      continue
    }
    const defEl = defEls.get(w.id)
    const egEl = egEls.get(w.id)
    const defOverflow = Boolean(defEl && defEl.scrollHeight > defEl.clientHeight + 1)
    const egOverflow = Boolean(egEl && egEl.scrollHeight > egEl.clientHeight + 1)
    if (defOverflow || egOverflow) {
      next.add(w.id)
    }
  }
  overflowIds.value = next
}

function scheduleMeasure(): void {
  if (measureRafId) cancelAnimationFrame(measureRafId)
  void nextTick(() => {
    measureRafId = requestAnimationFrame(() => {
      measureRafId = 0
      measureOverflow()
    })
  })
}

watch(
  () => props.filteredWords.map((w) => `${w.id}\u0000${w.def}\u0000${w.eg}`).join('\n'),
  () => {
    const validIds = new Set(props.filteredWords.map((w) => w.id))
    let expandedChanged = false
    const nextExpanded = new Set<string>()
    for (const id of expandedIds.value) {
      if (validIds.has(id)) nextExpanded.add(id)
      else expandedChanged = true
    }
    if (expandedChanged) expandedIds.value = nextExpanded
    scheduleMeasure()
  },
  { immediate: true }
)

watch(
  listRef,
  (el, prev) => {
    if (prev && resizeObserver) resizeObserver.unobserve(prev)
    if (el && resizeObserver) {
      resizeObserver.observe(el)
      scheduleMeasure()
    }
  }
)

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      scheduleMeasure()
    })
    if (listRef.value) resizeObserver.observe(listRef.value)
  }
  scheduleMeasure()
})

onBeforeUnmount(() => {
  if (measureRafId) cancelAnimationFrame(measureRafId)
  resizeObserver?.disconnect()
  resizeObserver = null
  defEls.clear()
  egEls.clear()
})
</script>

<template>
  <div class="vocab-table-wrap">
    <div class="vocab-filters">
      <div class="filter-search">
        <AppIcon name="search" :size="14" class="filter-search-icon" />
        <input
          :value="query"
          placeholder="搜索单词、释义、例句、来源或文件夹…"
          @input="emit('update:query', ($event.target as HTMLInputElement).value)"
        />
        <button
          v-if="query"
          type="button"
          class="filter-search-clear"
          title="清空搜索"
          aria-label="清空搜索"
          @click="emit('update:query', '')"
        >
          <AppIcon name="close" :size="11" />
        </button>
      </div>

      <div class="filter-controls">
        <div v-if="folderFilterOptions.length > 1" class="filter-select-wrap select-folder">
          <select
            :value="folderFilter"
            class="filter-select"
            aria-label="按文件夹筛选"
            :title="folderFilter === 'all' ? '全部文件夹' : (folderFilterOptions.find((item) => item.folder.id === folderFilter)?.folder.name ?? '')"
            @change="emit('update:folderFilter', ($event.target as HTMLSelectElement).value)"
          >
            <option value="all">全部文件夹</option>
            <option v-for="item in folderFilterOptions" :key="item.folder.id" :value="item.folder.id">
              {{ '　'.repeat(item.relDepth) }}{{ item.relDepth > 0 ? '└ ' : '' }}{{ item.folder.name }}
            </option>
          </select>
          <AppIcon name="chevron-down" :size="12" class="select-chevron" />
        </div>

        <div class="filter-select-wrap select-source">
          <select
            :value="sourceFilter"
            class="filter-select"
            aria-label="按来源文档筛选"
            :title="sourceFilter === 'all' ? '全部来源' : sourceFilter"
            @change="emit('update:sourceFilter', ($event.target as HTMLSelectElement).value)"
          >
            <option value="all">全部来源</option>
            <option v-for="s in sources" :key="s" :value="s">{{ s }}</option>
          </select>
          <AppIcon name="chevron-down" :size="12" class="select-chevron" />
        </div>

        <div class="filter-select-wrap select-status">
          <select
            :value="knownFilter"
            class="filter-select"
            aria-label="按掌握状态筛选"
            @change="emit('update:knownFilter', ($event.target as HTMLSelectElement).value as 'all' | 'known' | 'unknown')"
          >
            <option value="all">全部状态</option>
            <option value="unknown">待复习</option>
            <option value="known">已掌握</option>
          </select>
          <AppIcon name="chevron-down" :size="12" class="select-chevron" />
        </div>
      </div>

      <div class="filter-meta">
        <button v-if="hasActiveFilters" type="button" class="mini-btn" @click="emit('resetFilters')">重置</button>
        <span class="filter-count">{{ filteredWords.length }} / {{ totalActiveCount }}</span>
      </div>
    </div>

    <div class="lexicon-scroll">
      <div v-if="filteredWords.length > 0" ref="listRef" class="lexicon-list" role="table" aria-label="单词列表">
        <div class="lexicon-head" role="row">
          <div class="lexicon-th" role="columnheader">单词</div>
          <div class="lexicon-th" role="columnheader">释义与例句</div>
          <div class="lexicon-th" role="columnheader">来源与收录</div>
          <div class="lexicon-th" role="columnheader">状态</div>
          <div class="lexicon-th" role="columnheader" aria-label="操作" />
        </div>

        <div class="lexicon-body" role="rowgroup">
          <article
            v-for="v in filteredWords"
            :key="v.id"
            class="lexicon-row"
            :class="{ 'row-known': v.known }"
            role="row"
          >
            <div class="col-word" role="cell">
              <div class="word-cell-main">
                <span class="word-head" lang="en">{{ v.word }}</span>
                <span v-if="v.pos" class="pos-tag">{{ v.pos }}</span>
              </div>
              <span v-if="v.phon" class="phon-text">{{ v.phon }}</span>
            </div>

            <div class="col-def" role="cell">
              <div class="def-content">
                <p
                  v-if="v.def"
                  :ref="(el) => setDefEl(v.id, el)"
                  class="def-text"
                  :class="{ clamped: !isExpanded(v.id) }"
                  :title="!isExpanded(v.id) ? v.def : undefined"
                >
                  {{ v.def }}
                </p>
                <div v-else class="missing-def">
                  <span>待补充释义</span>
                  <button
                    type="button"
                    class="btn btn-subtle btn-sm enrich-btn"
                    :disabled="enrichingIds.has(v.id)"
                    @click="emit('enrich', v)"
                  >
                    <AppIcon name="sparkle" :size="11" />
                    <span>{{ enrichingIds.has(v.id) ? '查询中…' : 'AI 补全' }}</span>
                  </button>
                </div>

                <p
                  v-if="v.eg"
                  :ref="(el) => setEgEl(v.id, el)"
                  class="eg-text"
                  :class="{ clamped: !isExpanded(v.id) }"
                  :title="!isExpanded(v.id) ? v.eg : undefined"
                >
                  {{ v.eg }}
                </p>

                <button
                  v-if="shouldShowToggle(v.id)"
                  type="button"
                  class="def-toggle-btn"
                  :aria-expanded="isExpanded(v.id)"
                  @click="toggleExpand(v.id)"
                >
                  <span>{{ isExpanded(v.id) ? '收起' : '展开全文' }}</span>
                  <AppIcon name="chevron-down" :size="11" class="def-toggle-icon" :class="{ rotated: isExpanded(v.id) }" />
                </button>
              </div>
            </div>

            <div class="col-src" role="cell">
              <div class="src-doc" :title="v.src">{{ v.src || '手动添加' }}</div>
              <div class="src-meta">
                <span v-if="wordFolderPath(v)" class="src-folder" :title="wordFolderPath(v)">
                  <AppIcon name="folder" :size="11" />
                  <span class="src-folder-name">{{ wordFolderPath(v) }}</span>
                </span>
                <span v-if="wordFolderPath(v)" class="src-sep" aria-hidden="true">·</span>
                <span class="src-time">{{ formatWordTime(v.createdAt, v.time) }}</span>
              </div>
            </div>

            <div class="col-status" role="cell">
              <button
                type="button"
                class="status-pill"
                :class="v.known ? 'known' : 'unknown'"
                :title="v.known ? '点击改为待复习' : '点击标记为已掌握'"
                @click="emit('toggleKnown', v)"
              >
                <AppIcon v-if="v.known" name="check" :size="11" />
                <span>{{ v.known ? '已掌握' : '待复习' }}</span>
              </button>
            </div>

            <div class="col-ops" role="cell">
              <button type="button" class="row-op-btn" title="编辑词条" @click="emit('edit', v)">
                <AppIcon name="edit" :size="13" />
              </button>
              <button type="button" class="row-op-btn danger" title="删除词条" @click="emit('remove', v.id)">
                <AppIcon name="trash" :size="13" />
              </button>
            </div>
          </article>
        </div>
      </div>

      <!-- 空态 1 -->
      <div v-else-if="totalActiveCount === 0" class="empty-stage">
        <div class="empty-emblem">
          <AppIcon name="vocab" :size="26" :stroke-width="1.35" />
        </div>
        <h2 class="empty-title">
          {{ activeWordbook ? `「${activeWordbook.name}」暂无词汇` : '单词本还是空的' }}
        </h2>
        <p class="empty-desc">
          <template v-if="activeWordbook">
            在所选文件夹及其子目录的文档中查词后会自动归入此处，也可手动录入新词。
          </template>
          <template v-else>
            在阅读页双击或触控板重按英文单词（或在 PDF 中点击段落取词），即可语境释义并自动收录。
          </template>
        </p>
        <div class="empty-actions">
          <button type="button" class="btn btn-primary" @click="emit('addWord')">
            <AppIcon name="plus" :size="14" />
            <span>手动添加单词</span>
          </button>
          <button type="button" class="btn" @click="emit('goRead')">
            <span>{{ hasCurrentDoc ? '回到阅读' : '去书架打开文档' }}</span>
            <AppIcon name="arrow-right" :size="13" />
          </button>
        </div>
      </div>

      <!-- 空态 2 -->
      <div v-else class="empty-stage compact">
        <div class="empty-emblem small">
          <AppIcon name="search" :size="20" />
        </div>
        <h2 class="empty-title">没有匹配的词条</h2>
        <p class="empty-desc">尝试调整搜索关键词或状态筛选条件。</p>
        <button type="button" class="btn" @click="emit('resetFilters')">重置筛选条件</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.vocab-table-wrap {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.lexicon-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  container-type: inline-size;
}

.vocab-filters {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 11px 24px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  flex-wrap: wrap;
  flex-shrink: 0;
}

.filter-search {
  position: relative;
  flex: 1 1 220px;
  min-width: 190px;
  max-width: 380px;
  display: flex;
  align-items: center;
}

.filter-search-icon {
  position: absolute;
  left: 10px;
  color: var(--ink-muted);
  pointer-events: none;
}

.filter-search input {
  width: 100%;
  height: 32px;
  padding: 0 28px 0 32px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  color: var(--ink-primary);
  font-size: var(--text-sm);
  outline: none;
  transition: background 0.16s, border-color 0.16s, box-shadow 0.16s;
}

.filter-search input::placeholder {
  color: var(--ink-faint);
}

.filter-search input:focus {
  background: var(--bg-elevated);
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-ring);
}

.filter-search-clear {
  position: absolute;
  right: 6px;
  border: none;
  background: transparent;
  color: var(--ink-muted);
  width: 18px;
  height: 18px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.filter-search-clear:hover {
  background: var(--bg-hover);
  color: var(--ink-primary);
}

.filter-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}

.filter-select-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-width: 0;
}

.filter-select-wrap.select-folder {
  width: 136px;
}

.filter-select-wrap.select-source {
  width: 176px;
}

.filter-select-wrap.select-status {
  width: 102px;
}

.filter-select {
  width: 100%;
  height: 32px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  padding: 0 26px 0 10px;
  font-size: var(--text-sm);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  cursor: pointer;
  outline: none;
  appearance: none;
  -webkit-appearance: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: background 0.16s, border-color 0.16s, color 0.16s;
}

.filter-select:hover {
  border-color: var(--border-default);
  color: var(--ink-primary);
}

.filter-select:focus {
  border-color: var(--accent);
  background: var(--bg-elevated);
  color: var(--ink-primary);
  box-shadow: 0 0 0 3px var(--accent-ring);
}

.select-chevron {
  position: absolute;
  right: 9px;
  color: var(--ink-muted);
  pointer-events: none;
}

.filter-meta {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.filter-count {
  color: var(--ink-muted);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}

/* ============ 平衡五栏词表（CSS Grid） ============ */
.lexicon-list {
  --lexicon-cols: minmax(168px, 212px) minmax(0, 2fr) minmax(180px, 1fr) 82px 62px;
  --lexicon-gap: 20px;
  width: 100%;
}

.lexicon-head {
  display: grid;
  grid-template-columns: var(--lexicon-cols);
  column-gap: var(--lexicon-gap);
  align-items: center;
  padding: 9px 24px;
  border-bottom: 1px solid var(--border-subtle);
  position: sticky;
  top: 0;
  background: var(--bg-surface);
  z-index: 2;
}

.lexicon-th {
  color: var(--ink-muted);
  font-weight: var(--weight-medium);
  font-size: var(--text-xs);
  letter-spacing: var(--tracking-wide);
  user-select: none;
}

.lexicon-body {
  display: flex;
  flex-direction: column;
}

.lexicon-row {
  display: grid;
  grid-template-columns: var(--lexicon-cols);
  column-gap: var(--lexicon-gap);
  align-items: start;
  padding: 14px 24px;
  border-bottom: 1px solid var(--border-subtle);
  transition: background 0.14s var(--ease-out);
}

.lexicon-row:hover {
  background: var(--bg-hover);
}

.lexicon-row.row-known {
  opacity: 0.72;
}

.lexicon-row.row-known:hover {
  opacity: 0.92;
}

/* 1. 单词列 */
.col-word {
  min-width: 0;
}

.word-cell-main {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex-wrap: wrap;
}

.word-head {
  font-family: var(--font-en-serif);
  font-size: var(--text-lg);
  font-weight: var(--weight-bold);
  line-height: var(--leading-tight);
  color: var(--ink-primary);
  word-break: break-word;
}

.pos-tag {
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  letter-spacing: var(--tracking-wide);
  color: var(--accent-ink);
  background: var(--accent-soft);
  border-radius: 4px;
  padding: 1px 6px;
  flex-shrink: 0;
}

.phon-text {
  display: block;
  margin-top: 3px;
  font-family: var(--font-phonetic);
  color: var(--ink-muted);
  font-size: var(--text-xs);
  line-height: var(--leading-snug);
  word-break: break-word;
}

/* 2. 释义与例句列（控制行宽与篇幅） */
.col-def {
  min-width: 0;
}

.def-content {
  max-width: 560px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.def-text {
  width: 100%;
  font-size: var(--text-base);
  line-height: var(--leading-normal);
  color: var(--ink-primary);
  word-break: break-word;
}

.def-text.clamped {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.missing-def {
  color: var(--ink-muted);
  font-size: var(--text-sm);
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.enrich-btn {
  padding: 3px 8px;
  font-size: var(--text-xs);
}

.eg-text {
  width: 100%;
  margin-top: 6px;
  padding-left: 9px;
  border-left: 2px solid var(--border-default);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--ink-muted);
  word-break: break-word;
}

.eg-text.clamped {
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.def-toggle-btn {
  margin-top: 5px;
  padding: 1px 0;
  border: none;
  background: transparent;
  color: var(--accent-ink);
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  line-height: var(--leading-tight);
  display: inline-flex;
  align-items: center;
  gap: 3px;
  cursor: pointer;
  opacity: 0.85;
  transition: opacity 0.14s, color 0.14s;
}

.def-toggle-btn:hover {
  opacity: 1;
  color: var(--accent);
}

.def-toggle-icon {
  transition: transform 0.18s var(--ease-out);
}

.def-toggle-icon.rotated {
  transform: rotate(180deg);
}

/* 3. 来源与收录列 */
.col-src {
  min-width: 0;
  padding-top: 1px;
}

.src-doc {
  color: var(--ink-secondary);
  font-size: var(--text-sm);
  line-height: var(--leading-snug);
  word-break: break-word;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.src-meta {
  margin-top: 5px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px 6px;
  font-size: var(--text-xs);
  line-height: var(--leading-snug);
  color: var(--ink-muted);
}

.src-folder {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--accent-ink);
  min-width: 0;
  max-width: 140px;
}

.src-folder-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.src-sep {
  color: var(--ink-faint);
}

.src-time {
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* 4. 状态列 */
.col-status {
  display: flex;
  align-items: center;
  padding-top: 1px;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid transparent;
  border-radius: 999px;
  padding: 3px 9px;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  line-height: var(--leading-tight);
  cursor: pointer;
  white-space: nowrap;
  transition: transform 0.12s, background 0.15s, border-color 0.15s;
}

.status-pill:active {
  transform: scale(0.96);
}

.status-pill.known {
  background: var(--sage-soft);
  color: var(--sage);
  border-color: var(--sage-border);
}

.status-pill.unknown {
  background: var(--amber-soft);
  color: var(--amber);
  border-color: var(--amber-border);
}

/* 5. 操作列 */
.col-ops {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
  margin-top: -2px;
}

.row-op-btn {
  border: none;
  background: transparent;
  color: var(--ink-muted);
  width: 28px;
  height: 28px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0.55;
  transition: opacity 0.14s, background 0.14s, color 0.14s;
}

.lexicon-row:hover .row-op-btn,
.lexicon-row:focus-within .row-op-btn {
  opacity: 1;
}

.row-op-btn:hover {
  background: var(--bg-hover);
  color: var(--ink-primary);
}

.row-op-btn.danger:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

/* 容器响应式：中窄窗口下保持各栏平衡不溢出 */
@container (max-width: 940px) {
  .lexicon-list {
    --lexicon-cols: minmax(144px, 176px) minmax(0, 1.9fr) minmax(150px, 1fr) 76px 58px;
    --lexicon-gap: 14px;
  }
}

@container (max-width: 740px) {
  .lexicon-head {
    display: none;
  }

  .lexicon-row {
    grid-template-columns: minmax(0, 1fr) auto;
    row-gap: 8px;
    column-gap: 12px;
  }

  .col-word {
    grid-column: 1;
    grid-row: 1;
  }

  .col-status {
    grid-column: 2;
    grid-row: 1;
    justify-content: flex-end;
  }

  .col-def {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .col-src {
    grid-column: 1;
    grid-row: 3;
  }

  .col-ops {
    grid-column: 2;
    grid-row: 3;
    align-self: end;
    margin-top: 0;
  }
}

.empty-stage {
  margin: 56px auto 40px;
  max-width: 410px;
  padding: 36px 28px;
  border-radius: var(--radius-lg);
  border: 1px dashed var(--border-default);
  background: var(--bg-subtle);
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 12px;
}

.empty-stage.compact {
  margin-top: 44px;
  padding: 28px 24px;
}

.empty-emblem {
  width: 56px;
  height: 56px;
  border-radius: 16px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  color: var(--accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--shadow-xs);
}

.empty-emblem.small {
  width: 44px;
  height: 44px;
  border-radius: 12px;
}

.empty-title {
  font-family: var(--font-display);
  font-size: var(--text-lg);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-snug);
  color: var(--ink-primary);
}

.empty-desc {
  font-size: var(--text-sm);
  line-height: var(--leading-relaxed);
  color: var(--ink-muted);
}

.empty-actions {
  margin-top: 4px;
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  justify-content: center;
}
</style>
