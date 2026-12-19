<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { WordItem, Wordbook } from '@shared/types'
import { ALL_WORDBOOK_ID, ROOT_FOLDER } from '@shared/types'
import {
  collectDescendantFolderIds,
  createDocFolderLookup,
  flattenFolderTree,
  getFolderPath,
  getWordbookScopeSummary,
  getWordsForWordbook,
  normalizeWordText,
  resolveWordFolderIdWithLookup
} from '@shared/wordbooks'
import { DICT } from '@renderer/data/dict'
import { refreshVocab, store, ui } from '@renderer/stores/app'
import { toast } from '@renderer/utils/toast'
import AppIcon from '@renderer/components/AppIcon.vue'
import VocabSidebar from '@renderer/components/vocab/VocabSidebar.vue'
import VocabLexiconTable from '@renderer/components/vocab/VocabLexiconTable.vue'
import VocabReviewStage from '@renderer/components/vocab/VocabReviewStage.vue'
import VocabWordbookModal from '@renderer/components/vocab/VocabWordbookModal.vue'
import VocabWordModal from '@renderer/components/vocab/VocabWordModal.vue'

type Mode = 'list' | 'review'

const mode = ref<Mode>('list')
const query = ref('')
const folderFilter = ref('all')
const sourceFilter = ref('all')
const knownFilter = ref<'all' | 'known' | 'unknown'>('all')
const enrichingIds = ref<Set<string>>(new Set())

const reviewStageRef = ref<InstanceType<typeof VocabReviewStage> | null>(null)
const bookModalRef = ref<InstanceType<typeof VocabWordbookModal> | null>(null)
const wordModalRef = ref<InstanceType<typeof VocabWordModal> | null>(null)

let reviewSeq = 0
const reviewSession = ref<{ key: number; words: WordItem[]; scopeLabel: string } | null>(null)

/* ============ 派生数据 ============ */
const flatFolders = computed(() => flattenFolderTree(store.folders))
const docLookup = computed(() => createDocFolderLookup(store.docs))

const activeWordbook = computed<Wordbook | null>(() => {
  if (ui.activeWordbookId === ALL_WORDBOOK_ID) return null
  return store.wordbooks.find((wb) => wb.id === ui.activeWordbookId) ?? null
})

watch(
  () => store.wordbooks,
  (list) => {
    if (ui.activeWordbookId !== ALL_WORDBOOK_ID && !list.some((wb) => wb.id === ui.activeWordbookId)) {
      selectWordbook(ALL_WORDBOOK_ID)
    }
  }
)

const activeScopeSummary = computed(() =>
  activeWordbook.value ? getWordbookScopeSummary(activeWordbook.value, store.folders) : null
)

const activeWords = computed<WordItem[]>(() =>
  getWordsForWordbook(activeWordbook.value, store.words, store.docs, store.folders)
)

const masteredCount = computed(() => activeWords.value.filter((w) => w.known).length)
const pendingCount = computed(() => activeWords.value.length - masteredCount.value)
const masteryPct = computed(() =>
  activeWords.value.length > 0 ? Math.round((masteredCount.value / activeWords.value.length) * 100) : 0
)

function wordFolderId(word: WordItem): string | null {
  return resolveWordFolderIdWithLookup(word, docLookup.value)
}

function wordFolderPath(word: WordItem): string {
  const fid = wordFolderId(word)
  if (!fid) return ''
  return getFolderPath(fid, store.folders)
}

const folderFilterOptions = computed(() => {
  const list = !activeWordbook.value
    ? flatFolders.value
    : flatFolders.value.filter((item) => (activeScopeSummary.value?.allFolderIds ?? new Set<string>()).has(item.folder.id))
  const minDepth = list.reduce((min, item) => Math.min(min, item.depth), list[0]?.depth ?? 0)
  return list.map((item) => ({
    ...item,
    relDepth: Math.max(0, item.depth - minDepth)
  }))
})

const sources = computed(() => [...new Set(activeWords.value.map((w) => w.src).filter(Boolean))])

const hasActiveFilters = computed(
  () =>
    query.value.trim().length > 0 ||
    folderFilter.value !== 'all' ||
    sourceFilter.value !== 'all' ||
    knownFilter.value !== 'all'
)

const filteredWords = computed(() => {
  const q = query.value.trim().toLowerCase()
  const filterFolderIds = folderFilter.value === 'all'
    ? null
    : collectDescendantFolderIds([folderFilter.value], store.folders)

  return activeWords.value.filter((w) => {
    const fId = wordFolderId(w)
    const fPath = fId ? getFolderPath(fId, store.folders) : ''
    const matchesQuery =
      !q ||
      `${w.word} ${w.def} ${w.eg} ${w.src} ${fPath}`.toLowerCase().includes(q)
    const matchesFolder = !filterFolderIds || (fId !== null && filterFolderIds.has(fId))
    const matchesSource = sourceFilter.value === 'all' || w.src === sourceFilter.value
    const matchesKnown =
      knownFilter.value === 'all' || (knownFilter.value === 'known' ? Boolean(w.known) : !w.known)
    return matchesQuery && matchesFolder && matchesSource && matchesKnown
  })
})

function bookWordCount(book: Wordbook): number {
  return getWordsForWordbook(book, store.words, store.docs, store.folders).length
}

function bookScopeLabel(book: Wordbook): string {
  const summary = getWordbookScopeSummary(book, store.folders)
  if (summary.boundFolders.length === 0) {
    return summary.missingFolderIds.length > 0 ? '原绑定文件夹已移除' : '未绑定文件夹'
  }
  const names = summary.boundFolders.map((f) => f.name).join('、')
  if (summary.includedSubfolders.length > 0) {
    return `${names}（含 ${summary.includedSubfolders.length} 子目录）`
  }
  return names
}

/* ============ 切换单词本 & 筛选 ============ */
function selectWordbook(id: string): void {
  ui.activeWordbookId = id
  mode.value = 'list'
  folderFilter.value = 'all'
  sourceFilter.value = 'all'
}

function resetFilters(): void {
  query.value = ''
  folderFilter.value = 'all'
  sourceFilter.value = 'all'
  knownFilter.value = 'all'
}

function goRead(): void {
  ui.activeView = ui.currentDocId ? 'reader' : 'shelf'
}

/* ============ 弹窗触发 ============ */
function openAddWordModal(): void {
  const defaultFolderId = activeWordbook.value
    ? (activeScopeSummary.value?.boundFolders[0]?.id ?? store.folders[0]?.id ?? ROOT_FOLDER)
    : (folderFilter.value !== 'all' ? folderFilter.value : (store.folders[0]?.id ?? ROOT_FOLDER))
  wordModalRef.value?.openAdd(defaultFolderId)
}

function openEditWordModal(item: WordItem): void {
  wordModalRef.value?.openEdit(item)
}

/* ============ 词条操作与 AI 补全 ============ */
async function toggleKnown(item: WordItem): Promise<void> {
  const nextKnown = !item.known
  store.words = await window.electronAPI.wordsUpdate({
    id: item.id,
    known: nextKnown,
    lastReviewedAt: Date.now()
  })
  toast(nextKnown ? `「${item.word}」已标记为已掌握` : `「${item.word}」已重置为待复习`)
}

async function enrichWord(item: WordItem): Promise<void> {
  if (enrichingIds.value.has(item.id)) return
  const norm = normalizeWordText(item.word)
  const dictHit = DICT[norm]
  if (dictHit) {
    store.words = await window.electronAPI.wordsUpdate({
      id: item.id,
      phon: item.phon || dictHit.phon,
      def: dictHit.def
    })
    toast(`已补全「${item.word}」释义`)
    return
  }
  enrichingIds.value.add(item.id)
  try {
    const fPath = wordFolderPath(item)
    const result = await window.electronAPI.lookupWord({
      word: item.word,
      context: {
        docTitle: item.src,
        domain: fPath || '通用英文',
        terms: [],
        sentence: item.eg
      }
    })
    store.words = await window.electronAPI.wordsUpdate({
      id: item.id,
      phon: result.phon || item.phon,
      pos: result.pos || item.pos,
      def: result.def || item.def,
      eg: item.eg || result.eg
    })
    toast(`已通过 LLM 补全「${item.word}」`)
  } catch (err) {
    toast(err instanceof Error ? `补全失败：${err.message}` : '补全失败，请检查 LLM 设置')
  } finally {
    enrichingIds.value.delete(item.id)
  }
}

async function remove(id: string): Promise<void> {
  const w = store.words.find((item) => item.id === id)
  if (!w) return
  store.words = await window.electronAPI.wordsRemove(id)
  toast(`已删除「${w.word}」`)
}

/* ============ 复习模式入口 ============ */
function startReview(reviewAll = false): void {
  const bookTitle = activeWordbook.value ? activeWordbook.value.name : '全部单词'
  let pool: WordItem[]
  let scopeLabel: string
  if (!reviewAll && hasActiveFilters.value) {
    pool = filteredWords.value
    scopeLabel = `${bookTitle} · 当前筛选`
  } else if (!reviewAll) {
    const unknownOnly = activeWords.value.filter((w) => !w.known)
    if (unknownOnly.length > 0) {
      pool = unknownOnly
      scopeLabel = `${bookTitle} · 待复习`
    } else {
      pool = activeWords.value
      scopeLabel = `${bookTitle} · 全部巩固`
    }
  } else {
    pool = activeWords.value
    scopeLabel = `${bookTitle} · 全部单词`
  }

  if (pool.length === 0) {
    toast(activeWordbook.value ? `单词本「${activeWordbook.value.name}」还没有可复习的单词` : '单词本还是空的，先去阅读页查几个词吧')
    return
  }

  reviewSession.value = {
    key: ++reviewSeq,
    words: [...pool],
    scopeLabel
  }
  mode.value = 'review'
}

function backToList(): void {
  mode.value = 'list'
}

async function exportWords(format: 'csv' | 'md'): Promise<void> {
  const wordbookId = activeWordbook.value?.id ?? ALL_WORDBOOK_ID
  const filename = activeWordbook.value ? `单词本-${activeWordbook.value.name}` : '全部单词'
  const content = await window.electronAPI.wordsExport({ format, wordbookId })
  const blob = new Blob([content], {
    type: format === 'csv' ? 'text/csv;charset=utf-8' : 'text/markdown;charset=utf-8'
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${filename}.${format}`
  a.click()
  URL.revokeObjectURL(url)
  toast(`已导出「${filename}」（${format.toUpperCase()}）`)
}

function onKeyDown(e: KeyboardEvent): void {
  if (bookModalRef.value?.isOpen() || wordModalRef.value?.isOpen()) {
    if (e.key === 'Escape') {
      bookModalRef.value?.closeAll()
      wordModalRef.value?.close()
    }
    return
  }
  if (mode.value !== 'review') return
  reviewStageRef.value?.handleKeyDown(e)
}

onMounted(async () => {
  window.addEventListener('keydown', onKeyDown)
  await refreshVocab()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
})
</script>

<template>
  <div class="view vocab-view">
    <VocabSidebar
      :active-wordbook-id="ui.activeWordbookId"
      :total-words-count="store.words.length"
      :wordbooks="store.wordbooks"
      :book-word-count="bookWordCount"
      :book-scope-label="bookScopeLabel"
      @select="selectWordbook"
      @create="bookModalRef?.openCreate()"
      @edit="bookModalRef?.openEdit($event)"
      @delete="bookModalRef?.openDelete($event)"
    />

    <!-- 右侧：当前单词本详情 / 闪卡复习 -->
    <section class="vocab-main">
      <div class="vocab-head">
        <div class="head-left">
          <h1 class="vocab-title">
            {{ mode === 'review' ? '闪卡复习' : (activeWordbook ? activeWordbook.name : '全部单词') }}
          </h1>

          <div v-if="mode === 'list'" class="mastery-summary">
            <span class="stat-item">共 <b>{{ activeWords.length }}</b> 词</span>
            <span class="stat-dot" />
            <span class="stat-item sage">已掌握 <b>{{ masteredCount }}</b></span>
            <span class="stat-dot" />
            <span class="stat-item amber">待复习 <b>{{ pendingCount }}</b></span>
            <div v-if="activeWords.length > 0" class="mini-mastery-bar" :title="`掌握率 ${masteryPct}%`">
              <div class="mini-mastery-fill" :style="{ width: masteryPct + '%' }" />
            </div>
          </div>
        </div>

        <div v-if="mode === 'list'" class="head-actions">
          <button v-if="activeWordbook" class="btn btn-ghost btn-sm" @click="bookModalRef?.openEdit(activeWordbook)">
            <AppIcon name="sliders" :size="13" />
            <span>范围</span>
          </button>
          <button class="btn btn-sm" @click="openAddWordModal">
            <AppIcon name="plus" :size="13" />
            <span>添加单词</span>
          </button>
          <button class="btn btn-primary btn-sm" @click="startReview(false)">
            <AppIcon name="sparkle" :size="13" />
            <span>开始复习</span>
          </button>
          <div class="export-group">
            <button class="btn btn-ghost btn-sm" title="导出 CSV 表格" @click="exportWords('csv')">
              <AppIcon name="export" :size="12" />
              <span>CSV</span>
            </button>
            <button class="btn btn-ghost btn-sm" title="导出 Markdown 笔记" @click="exportWords('md')">
              <span>MD</span>
            </button>
          </div>
        </div>
        <div v-else class="head-actions">
          <button class="btn btn-sm" @click="backToList">
            <AppIcon name="arrow-left" :size="13" />
            <span>返回词表</span>
          </button>
        </div>
      </div>

      <!-- 自定义单词本的文件夹收录范围条 -->
      <div v-if="mode === 'list' && activeWordbook && activeScopeSummary" class="scope-strip">
        <span class="scope-label">收录范围</span>
        <span v-for="f in activeScopeSummary.boundFolders" :key="f.id" class="scope-pill">
          <AppIcon name="folder" :size="11" />
          <span>{{ getFolderPath(f.id, store.folders) || f.name }}</span>
        </span>
        <span
          v-if="activeScopeSummary.includedSubfolders.length > 0"
          class="scope-sub-pill"
          :title="activeScopeSummary.includedSubfolders.map((f) => getFolderPath(f.id, store.folders) || f.name).join('、')"
        >
          + 含 {{ activeScopeSummary.includedSubfolders.length }} 个子文件夹
        </span>
        <span v-if="activeScopeSummary.missingFolderIds.length > 0" class="scope-warn">
          <AppIcon name="alert" :size="12" />
          <span>有 {{ activeScopeSummary.missingFolderIds.length }} 个原绑定文件夹已删除</span>
          <button class="mini-btn" @click="bookModalRef?.openEdit(activeWordbook)">调整范围</button>
        </span>
      </div>

      <!-- 列表模式 -->
      <VocabLexiconTable
        v-if="mode === 'list'"
        v-model:query="query"
        v-model:folder-filter="folderFilter"
        v-model:source-filter="sourceFilter"
        v-model:known-filter="knownFilter"
        :folder-filter-options="folderFilterOptions"
        :sources="sources"
        :has-active-filters="hasActiveFilters"
        :filtered-words="filteredWords"
        :total-active-count="activeWords.length"
        :active-wordbook="activeWordbook"
        :has-current-doc="Boolean(ui.currentDocId)"
        :enriching-ids="enrichingIds"
        :word-folder-path="wordFolderPath"
        @reset-filters="resetFilters"
        @toggle-known="toggleKnown"
        @enrich="enrichWord"
        @edit="openEditWordModal"
        @remove="remove"
        @add-word="openAddWordModal"
        @go-read="goRead"
      />

      <!-- 闪卡复习模式 -->
      <VocabReviewStage
        v-else-if="reviewSession"
        ref="reviewStageRef"
        :session-key="reviewSession.key"
        :words="reviewSession.words"
        :scope-label="reviewSession.scopeLabel"
        :word-folder-path="wordFolderPath"
        @back="backToList"
        @restart="startReview"
      />
    </section>

    <VocabWordbookModal
      ref="bookModalRef"
      :flat-folders="flatFolders"
      :word-folder-id="wordFolderId"
      @created="selectWordbook"
    />

    <VocabWordModal
      ref="wordModalRef"
      :flat-folders="flatFolders"
      :doc-lookup="docLookup"
      :active-wordbook="activeWordbook"
      :has-bound-folders="(activeScopeSummary?.boundFolders.length ?? 0) > 0"
      :word-folder-id="wordFolderId"
    />
  </div>
</template>

<style scoped>
.vocab-view {
  background: var(--bg-surface);
}

.vocab-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-surface);
}

.vocab-head {
  min-height: 62px;
  padding: 10px 24px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  flex-shrink: 0;
}

.head-left {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
  flex-wrap: wrap;
}

.vocab-title {
  font-family: var(--font-display);
  font-size: var(--text-xl);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-tight);
  letter-spacing: var(--tracking-snug);
  color: var(--ink-primary);
}

.mastery-summary {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: var(--text-xs);
  color: var(--ink-muted);
}

.stat-item b {
  font-variant-numeric: tabular-nums;
  font-weight: var(--weight-semibold);
  color: var(--ink-primary);
}

.stat-item.sage b {
  color: var(--sage);
}

.stat-item.amber b {
  color: var(--amber);
}

.stat-dot {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: var(--border-strong);
}

.mini-mastery-bar {
  width: 56px;
  height: 5px;
  border-radius: 999px;
  background: var(--bg-recessed);
  overflow: hidden;
  margin-left: 2px;
}

.mini-mastery-fill {
  height: 100%;
  background: var(--sage);
  border-radius: 999px;
  transition: width 0.25s var(--ease-out);
}

.head-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-left: auto;
  flex-wrap: wrap;
}

.export-group {
  display: inline-flex;
  align-items: center;
  padding-left: 6px;
  margin-left: 2px;
  border-left: 1px solid var(--border-subtle);
  gap: 2px;
}

.scope-strip {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  padding: 9px 24px;
  background: var(--bg-subtle);
  border-bottom: 1px solid var(--border-subtle);
  font-size: var(--text-xs);
}

.scope-label {
  color: var(--ink-muted);
  font-weight: var(--weight-medium);
}

.scope-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--accent-soft);
  color: var(--accent-ink);
  border-radius: 999px;
  padding: 2px 10px;
  font-weight: var(--weight-medium);
}

.scope-sub-pill {
  background: var(--sage-soft);
  color: var(--sage);
  border-radius: 999px;
  padding: 2px 10px;
  font-weight: var(--weight-medium);
}

.scope-warn {
  color: var(--amber);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
</style>
