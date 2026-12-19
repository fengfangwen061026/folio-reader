<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { ImportProgressEvent } from '@shared/ipc'
import type { Folder } from '@shared/types'
import { ROOT_FOLDER } from '@shared/types'
import AssistantPanel from '@renderer/components/AssistantPanel.vue'
import AppIcon from '@renderer/components/AppIcon.vue'
import ShelfBulkBar from '@renderer/components/shelf/ShelfBulkBar.vue'
import ShelfConfirmDialog, {
  type ConfirmDialogPayload
} from '@renderer/components/shelf/ShelfConfirmDialog.vue'
import ShelfDocList from '@renderer/components/shelf/ShelfDocList.vue'
import ShelfFolderSidebar from '@renderer/components/shelf/ShelfFolderSidebar.vue'
import {
  assistantState,
  handleDocDeleted,
  importProgress,
  loadAll,
  refreshDocs,
  setAssistantScope,
  store,
  ui,
  validateAssistantScope
} from '@renderer/stores/app'
import { prefs } from '@renderer/stores/preferences'
import { toast } from '@renderer/utils/toast'

interface ConfirmDialogState extends ConfirmDialogPayload {
  onConfirm: () => Promise<void>
}

const importing = ref(false)
const docSearch = ref('')
const assistantPanel = ref<{ focusInput: () => void } | null>(null)
const sidebarRef = ref<{ cancelEditors: () => void } | null>(null)
const bulkBarRef = ref<{ cancelCreate: () => void; dismissOnEscape: () => boolean } | null>(null)
const confirmDialog = ref<ConfirmDialogState | null>(null)
const confirmBusy = ref(false)
const draggingDocIds = ref<string[]>([])
const dragOverFolderId = ref<string | null>(null)
const selectionMode = ref(false)
const selectedDocIds = ref<string[]>([])
const lastSelectedDocId = ref<string | null>(null)
const batchMoving = ref(false)

let unsubscribe: (() => void) | null = null

function errorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error) || !err.message) return fallback
  const cleaned = err.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '').trim()
  return cleaned || fallback
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target instanceof HTMLInputElement) {
    return target.type !== 'checkbox' && target.type !== 'radio' && target.type !== 'button'
  }
  const tag = target.tagName
  return tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

function handleGlobalKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    if (confirmDialog.value && !confirmBusy.value) {
      confirmDialog.value = null
      return
    }
    if (bulkBarRef.value?.dismissOnEscape()) {
      return
    }
    if (isSelecting.value && !batchMoving.value && !isEditableTarget(e.target)) {
      exitSelectionMode()
    }
    return
  }

  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
    if (isSelecting.value && !batchMoving.value && !confirmDialog.value && !isEditableTarget(e.target)) {
      e.preventDefault()
      selectedDocIds.value = visibleDocs.value.map((d) => d.id)
      lastSelectedDocId.value = visibleDocs.value[visibleDocs.value.length - 1]?.id ?? null
    }
  }
}

onMounted(async () => {
  window.addEventListener('keydown', handleGlobalKeydown)
  if (!store.loaded) await loadAll()
  unsubscribe = window.electronAPI.onImportProgress((e: ImportProgressEvent) => {
    importProgress[e.docId] = {
      phase: e.phase,
      pct: e.pct,
      message: e.message,
      translatedCount: e.translatedCount,
      totalCount: e.totalCount
    }
    const current = store.docs.find((doc) => doc.id === e.docId)
    if (current) {
      current.translatedCount = e.translatedCount
      current.pairsCount = e.totalCount || current.pairsCount
      current.translationStatus = e.phase === 'done' ? 'done' : e.phase === 'error' ? 'paused' : 'running'
    } else if (e.totalCount > 0) {
      void refreshDocs()
    }
    if (e.phase === 'done' || e.phase === 'error') {
      setTimeout(() => {
        delete importProgress[e.docId]
        refreshDocs()
      }, 1500)
    }
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown)
  unsubscribe?.()
})

const folderTree = computed(() => [{ id: 'all', name: '全部文件' }, ...store.folders])
const folderIdSet = computed(() => new Set(store.folders.map((f) => f.id)))

function docFolderId(doc: { folderId?: string }): string {
  return doc.folderId && folderIdSet.value.has(doc.folderId) ? doc.folderId : ROOT_FOLDER
}

const activeFolderName = computed(() => {
  if (ui.activeFolder === 'all') return '全部文件'
  return store.folders.find((f) => f.id === ui.activeFolder)?.name ?? '全部文件'
})

const folderDocs = computed(() =>
  ui.activeFolder === 'all'
    ? store.docs
    : store.docs.filter((d) => docFolderId(d) === ui.activeFolder)
)

const visibleDocs = computed(() => {
  const q = docSearch.value.trim().toLowerCase()
  if (!q) return folderDocs.value
  return folderDocs.value.filter((d) => {
    const haystack = `${d.name} ${d.title} ${d.profile?.domain ?? ''} ${d.profile?.summary ?? ''}`.toLowerCase()
    return haystack.includes(q)
  })
})

const activeImports = computed(() =>
  Object.entries(importProgress).filter(([, v]) => v.phase !== 'done' && v.phase !== 'error')
)

const boundDocId = computed(() =>
  assistantState.scope.type === 'doc' ? assistantState.scope.docId : null
)

const selectedDocIdSet = computed(() => new Set(selectedDocIds.value))
const selectedVisibleDocs = computed(() =>
  visibleDocs.value.filter((d) => selectedDocIdSet.value.has(d.id))
)
const selectedCount = computed(() => selectedVisibleDocs.value.length)
const isSelecting = computed(() => selectionMode.value || selectedCount.value > 0)
const allVisibleSelected = computed(
  () => visibleDocs.value.length > 0 && selectedCount.value === visibleDocs.value.length
)
const someVisibleSelected = computed(
  () => selectedCount.value > 0 && selectedCount.value < visibleDocs.value.length
)
const draggingDocIdSet = computed(() => new Set(draggingDocIds.value))

/** 一键加入目标文件夹：自定义文件夹优先，「未分类」置后 */
const quickTargetFolders = computed<Folder[]>(() => {
  const custom = store.folders.filter((f) => f.id !== ROOT_FOLDER)
  const root = store.folders.find((f) => f.id === ROOT_FOLDER)
  return root ? [...custom, root] : custom
})

watch(
  () => ui.activeFolder,
  () => {
    exitSelectionMode()
  }
)

watch(visibleDocs, (docs) => {
  if (selectedDocIds.value.length > 0) {
    const valid = new Set(docs.map((d) => d.id))
    const next = selectedDocIds.value.filter((id) => valid.has(id))
    if (next.length !== selectedDocIds.value.length) {
      selectedDocIds.value = next
    }
  }
  if (lastSelectedDocId.value && !docs.some((d) => d.id === lastSelectedDocId.value)) {
    lastSelectedDocId.value = null
  }
  if (docs.length === 0 && selectionMode.value) {
    exitSelectionMode()
  }
})

function alreadyAllInFolder(folderId: string): boolean {
  return selectedCount.value > 0 && selectedVisibleDocs.value.every((d) => docFolderId(d) === folderId)
}

function movableCountForFolder(folderId: string): number {
  return selectedVisibleDocs.value.filter((d) => docFolderId(d) !== folderId).length
}

function isTargetFolderDisabled(folderId: string): boolean {
  return batchMoving.value || selectedCount.value === 0 || alreadyAllInFolder(folderId)
}

function targetFolderTitle(folder: { id: string; name: string }): string {
  if (selectedCount.value === 0) return '请先勾选要加入文件夹的文件'
  if (alreadyAllInFolder(folder.id)) return `所选文件已在「${folder.name}」中`
  const movable = movableCountForFolder(folder.id)
  return movable < selectedCount.value
    ? `一键将 ${movable} 个文件加入「${folder.name}」（其余已在目标文件夹）`
    : `一键将 ${selectedCount.value} 个文件加入「${folder.name}」`
}

function folderCount(id: string): number {
  return id === 'all' ? store.docs.length : store.docs.filter((d) => docFolderId(d) === id).length
}

function clearSelection(): void {
  if (batchMoving.value) return
  selectedDocIds.value = []
  lastSelectedDocId.value = null
  bulkBarRef.value?.cancelCreate()
}

function exitSelectionMode(): void {
  selectionMode.value = false
  selectedDocIds.value = []
  lastSelectedDocId.value = null
  bulkBarRef.value?.cancelCreate()
}

function toggleSelectAll(): void {
  if (batchMoving.value) return
  if (allVisibleSelected.value) {
    selectedDocIds.value = []
    lastSelectedDocId.value = null
  } else {
    selectedDocIds.value = visibleDocs.value.map((d) => d.id)
    lastSelectedDocId.value = visibleDocs.value[visibleDocs.value.length - 1]?.id ?? null
  }
}

function toggleDocSelection(docId: string, event?: MouseEvent): void {
  if (batchMoving.value) return
  const next = new Set(selectedDocIds.value)
  const willSelect = !next.has(docId)
  selectionMode.value = true

  if (event?.shiftKey && lastSelectedDocId.value) {
    const docs = visibleDocs.value
    const anchorIdx = docs.findIndex((d) => d.id === lastSelectedDocId.value)
    const targetIdx = docs.findIndex((d) => d.id === docId)
    if (anchorIdx >= 0 && targetIdx >= 0) {
      const [start, end] = anchorIdx <= targetIdx ? [anchorIdx, targetIdx] : [targetIdx, anchorIdx]
      for (let i = start; i <= end; i++) {
        if (willSelect) next.add(docs[i].id)
        else next.delete(docs[i].id)
      }
      selectedDocIds.value = [...next]
      lastSelectedDocId.value = docId
      return
    }
  }

  if (willSelect) next.add(docId)
  else next.delete(docId)
  selectedDocIds.value = [...next]
  lastSelectedDocId.value = docId
}

function onFileCardClick(docId: string, event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  if (target?.closest('button, input, .doc-actions, .doc-lead')) return
  if (isSelecting.value || event.metaKey || event.ctrlKey || event.shiftKey) {
    toggleDocSelection(docId, event)
    return
  }
  openDoc(docId)
}

async function moveDocsToFolder(
  docIds: string[],
  folderId: string,
  options?: { clearSelectionOnMove?: boolean; createdFolderName?: string }
): Promise<boolean> {
  const uniqueIds = [...new Set(docIds)]
  if (uniqueIds.length === 0 || batchMoving.value) return false
  batchMoving.value = true
  try {
    const res = await window.electronAPI.docsMoveBatch({ ids: uniqueIds, folderId })
    await refreshDocs()
    const targetName =
      options?.createdFolderName ?? store.folders.find((f) => f.id === folderId)?.name ?? '未分类'

    if (options?.createdFolderName) {
      if (res.movedIds.length > 0) {
        toast(`已创建「${targetName}」并加入 ${res.movedIds.length} 个文件`)
      } else {
        toast(`已创建文件夹「${targetName}」`)
      }
    } else if (res.movedIds.length > 0) {
      if (res.skippedIds.length > 0) {
        toast(`已将 ${res.movedIds.length} 个文件加入「${targetName}」（${res.skippedIds.length} 个已在该文件夹）`)
      } else if (res.missingIds.length > 0) {
        toast(`已将 ${res.movedIds.length} 个文件加入「${targetName}」（${res.missingIds.length} 个文件已不存在）`)
      } else {
        toast(`已将 ${res.movedIds.length} 个文件加入「${targetName}」`)
      }
    } else if (res.skippedIds.length > 0) {
      toast(`所选文件已在「${targetName}」中`)
    } else {
      toast('未找到可移动的文件')
    }

    if (options?.clearSelectionOnMove !== false && (res.movedIds.length > 0 || res.skippedIds.length === 0)) {
      exitSelectionMode()
    }
    return res.movedIds.length > 0
  } catch (e) {
    toast(errorMessage(e, '批量加入文件夹失败'))
    await refreshDocs()
    return false
  } finally {
    batchMoving.value = false
  }
}

async function moveSelectedToFolder(folderId: string): Promise<void> {
  if (selectedCount.value === 0 || batchMoving.value) return
  const ids = selectedVisibleDocs.value.map((d) => d.id)
  await moveDocsToFolder(ids, folderId)
}

async function handleBatchCreatedFolder(folder: Folder): Promise<void> {
  const ids = selectedVisibleDocs.value.map((d) => d.id)
  await moveDocsToFolder(ids, folder.id, { createdFolderName: folder.name })
}

function removeFolder(id: string, name: string): void {
  const count = folderCount(id)
  confirmDialog.value = {
    title: '删除文件夹',
    message:
      count > 0
        ? `文件夹「${name}」内还有 ${count} 个文件。删除后，这些文件会保留并自动移回「未分类」，是否继续？`
        : `确认删除文件夹「${name}」？`,
    confirmText: count > 0 ? '移回未分类并删除' : '删除',
    danger: true,
    onConfirm: async () => {
      store.folders = await window.electronAPI.foldersRemove({ id, moveDocsToRoot: count > 0 })
      validateAssistantScope()
      await refreshDocs()
      if (ui.activeFolder === id) ui.activeFolder = 'all'
      toast(count > 0 ? `已删除文件夹，${count} 个文件已移回「未分类」` : '已删除文件夹')
    }
  }
}

async function runConfirmDialog(): Promise<void> {
  if (!confirmDialog.value || confirmBusy.value) return
  const action = confirmDialog.value.onConfirm
  confirmBusy.value = true
  try {
    await action()
    confirmDialog.value = null
  } catch (e) {
    toast(errorMessage(e, '操作失败'))
  } finally {
    confirmBusy.value = false
  }
}

function closeConfirmDialog(): void {
  if (confirmBusy.value) return
  confirmDialog.value = null
}

async function importFiles(): Promise<void> {
  if (importing.value) return
  importing.value = true
  try {
    const paths = await window.electronAPI.pickFiles()
    if (!paths.length) return
    const folderId = ui.activeFolder === 'all' ? ROOT_FOLDER : ui.activeFolder
    const metas = await window.electronAPI.docsImport({ paths, folderId })
    for (const meta of metas) {
      const existing = store.docs.findIndex((doc) => doc.id === meta.id)
      if (existing >= 0) store.docs[existing] = meta
      else store.docs.unshift(meta)
    }
    toast(`已开始导入 ${paths.length} 个文件`)
  } catch (e) {
    toast(errorMessage(e, '导入失败，请重试'))
  } finally {
    importing.value = false
  }
}

async function moveDoc(id: string, folderId: string): Promise<boolean> {
  const doc = store.docs.find((d) => d.id === id)
  if (doc && doc.folderId === folderId) return true
  try {
    await window.electronAPI.docsMove({ id, folderId })
    await refreshDocs()
    const targetName = store.folders.find((f) => f.id === folderId)?.name ?? '未分类'
    toast(`已移至「${targetName}」`)
    return true
  } catch (e) {
    toast(errorMessage(e, '移动文件失败'))
    await refreshDocs()
    return false
  }
}

function onDocDragStart(e: DragEvent, docId: string): void {
  const target = e.target as HTMLElement | null
  if (target?.closest('button, input')) {
    e.preventDefault()
    return
  }
  if (selectedDocIdSet.value.has(docId) && selectedVisibleDocs.value.length > 1) {
    draggingDocIds.value = selectedVisibleDocs.value.map((d) => d.id)
  } else {
    draggingDocIds.value = [docId]
  }
  if (e.dataTransfer) {
    e.dataTransfer.setData('text/plain', draggingDocIds.value.join(','))
    e.dataTransfer.effectAllowed = 'move'
  }
}

function onDocDragEnd(): void {
  draggingDocIds.value = []
  dragOverFolderId.value = null
}

function onFolderDragOver(e: DragEvent, folderId: string): void {
  if (folderId === 'all' || draggingDocIds.value.length === 0) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  dragOverFolderId.value = folderId
}

function onFolderDragLeave(e: DragEvent, folderId: string): void {
  if (dragOverFolderId.value !== folderId) return
  const current = e.currentTarget as HTMLElement | null
  const related = e.relatedTarget as Node | null
  if (current && related && current.contains(related)) return
  dragOverFolderId.value = null
}

async function onFolderDrop(e: DragEvent, folderId: string): Promise<void> {
  if (folderId === 'all') return
  e.preventDefault()
  const ids =
    draggingDocIds.value.length > 0
      ? [...draggingDocIds.value]
      : (e.dataTransfer?.getData('text/plain') || '')
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean)
  draggingDocIds.value = []
  dragOverFolderId.value = null
  if (ids.length === 0) return
  if (ids.length === 1) {
    const moved = await moveDoc(ids[0], folderId)
    if (moved && selectedDocIdSet.value.has(ids[0])) {
      const remaining = selectedDocIds.value.filter((id) => id !== ids[0])
      if (remaining.length === 0) {
        exitSelectionMode()
      } else {
        selectedDocIds.value = remaining
      }
    }
    return
  }
  await moveDocsToFolder(ids, folderId)
}

function removeDoc(id: string, name: string): void {
  confirmDialog.value = {
    title: '删除文档',
    message: `确认删除「${name}」？（包含译文与阅读进度，删除后不可恢复）`,
    confirmText: '删除',
    danger: true,
    onConfirm: async () => {
      await window.electronAPI.docsDelete(id)
      handleDocDeleted(id)
      await refreshDocs()
      toast('已删除')
    }
  }
}

async function continueTranslate(id: string): Promise<void> {
  await window.electronAPI.docsContinue(id)
  await refreshDocs()
}

async function askDoc(id: string): Promise<void> {
  await setAssistantScope({ type: 'doc', docId: id })
  prefs.assistantOpen = true
  await nextTick()
  assistantPanel.value?.focusInput()
}

function openDoc(id: string): void {
  ui.currentDocId = id
  ui.activeView = 'reader'
}
</script>

<template>
  <div class="view shelf-view">
    <ShelfFolderSidebar
      ref="sidebarRef"
      :folder-tree="folderTree"
      :active-folder="ui.activeFolder"
      :is-selecting="isSelecting"
      :selected-count="selectedCount"
      :batch-moving="batchMoving"
      :dragging-doc-count="draggingDocIds.length"
      :drag-over-folder-id="dragOverFolderId"
      :folder-count="folderCount"
      :already-all-in-folder="alreadyAllInFolder"
      :target-folder-title="targetFolderTitle"
      @select="ui.activeFolder = $event"
      @remove="removeFolder($event.id, $event.name)"
      @quick-add="moveSelectedToFolder"
      @drag-over="onFolderDragOver($event.event, $event.folderId)"
      @drag-leave="onFolderDragLeave($event.event, $event.folderId)"
      @drop="onFolderDrop($event.event, $event.folderId)"
    />

    <!-- 中间：书架主工作区 -->
    <section class="library-main">
      <div class="library-head">
        <div class="library-title-group">
          <h1 class="library-title">{{ activeFolderName }}</h1>
          <span class="library-count">{{ visibleDocs.length }} 篇</span>
        </div>

        <div class="library-controls">
          <div class="search-field">
            <AppIcon name="search" :size="14" class="search-icon" />
            <input
              v-model="docSearch"
              class="search-input"
              type="text"
              placeholder="筛选标题、领域或摘要…"
            />
            <button
              v-if="docSearch"
              type="button"
              class="search-clear"
              title="清空搜索"
              @click="docSearch = ''"
            >
              <AppIcon name="close" :size="12" />
            </button>
          </div>

          <button class="btn btn-primary" type="button" :disabled="importing" @click="importFiles">
            <AppIcon name="plus" :size="14" />
            <span>{{ importing ? '选择文件中…' : '导入文档' }}</span>
          </button>

          <button
            class="btn btn-ghost btn-icon"
            :class="{ 'rail-active': prefs.assistantOpen }"
            type="button"
            :title="prefs.assistantOpen ? '收起知识库助手' : '展开知识库助手'"
            @click="prefs.assistantOpen = !prefs.assistantOpen"
          >
            <AppIcon name="panel-right" :size="15" />
          </button>
        </div>
      </div>

      <ShelfBulkBar
        v-if="isSelecting && visibleDocs.length > 0"
        ref="bulkBarRef"
        :visible-count="visibleDocs.length"
        :selected-count="selectedCount"
        :all-visible-selected="allVisibleSelected"
        :some-visible-selected="someVisibleSelected"
        :batch-moving="batchMoving"
        :quick-target-folders="quickTargetFolders"
        :already-all-in-folder="alreadyAllInFolder"
        :is-target-folder-disabled="isTargetFolderDisabled"
        :target-folder-title="targetFolderTitle"
        @toggle-select-all="toggleSelectAll"
        @clear-selection="clearSelection"
        @exit-selection="exitSelectionMode"
        @move-to-folder="moveSelectedToFolder"
        @created-and-move="handleBatchCreatedFolder"
        @start-create="sidebarRef?.cancelEditors()"
      />

      <ShelfDocList
        :folder-docs-count="folderDocs.length"
        :visible-docs="visibleDocs"
        :active-imports="activeImports"
        :import-progress="importProgress"
        :importing="importing"
        :is-selecting="isSelecting"
        :selected-doc-id-set="selectedDocIdSet"
        :dragging-doc-id-set="draggingDocIdSet"
        :bound-doc-id="boundDocId"
        @import-files="importFiles"
        @clear-search="docSearch = ''"
        @card-click="onFileCardClick($event.docId, $event.event)"
        @toggle-select="toggleDocSelection($event.docId, $event.event)"
        @drag-start="onDocDragStart($event.event, $event.docId)"
        @drag-end="onDocDragEnd"
        @ask-doc="askDoc"
        @continue-translate="continueTranslate"
        @remove-doc="removeDoc($event.id, $event.name)"
      />
    </section>

    <AssistantPanel
      v-if="prefs.assistantOpen"
      ref="assistantPanel"
      :active-folder-id="ui.activeFolder"
      @open-doc="openDoc"
    />
  </div>

  <ShelfConfirmDialog
    :dialog="confirmDialog"
    :busy="confirmBusy"
    @close="closeConfirmDialog"
    @confirm="runConfirmDialog"
  />
</template>

<style scoped>
.shelf-view {
  background: var(--bg-surface);
}

.library-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-surface);
}

.library-head {
  height: 62px;
  padding: 0 24px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-shrink: 0;
}

.library-title-group {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}

.library-title {
  font-family: var(--font-display);
  font-size: var(--text-xl);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-tight);
  letter-spacing: var(--tracking-snug);
  color: var(--ink-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.library-count {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
  flex-shrink: 0;
}

.library-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.search-field {
  position: relative;
  display: flex;
  align-items: center;
  width: 210px;
}

.search-icon {
  position: absolute;
  left: 10px;
  color: var(--ink-muted);
  pointer-events: none;
}

.search-input {
  width: 100%;
  height: 32px;
  padding: 0 26px 0 30px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  color: var(--ink-primary);
  font-size: var(--text-sm);
  outline: none;
  transition: background 0.16s, border-color 0.16s, box-shadow 0.16s, width 0.2s var(--ease-out);
}

.search-input::placeholder {
  color: var(--ink-faint);
}

.search-input:focus {
  background: var(--bg-elevated);
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-ring);
}

.search-clear {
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

.search-clear:hover {
  background: var(--bg-hover);
  color: var(--ink-primary);
}

.rail-active {
  background: var(--accent-soft);
  color: var(--accent-ink);
}
</style>
