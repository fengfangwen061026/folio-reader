<script setup lang="ts">
import { computed, reactive } from 'vue'
import type { WordItem, Wordbook } from '@shared/types'
import {
  type FlatFolderItem,
  collectDescendantFolderIds,
  getWordsForWordbook,
  normalizeWordbookFolderIds
} from '@shared/wordbooks'
import { store } from '@renderer/stores/app'
import { toast } from '@renderer/utils/toast'
import AppIcon from '@renderer/components/AppIcon.vue'

const props = defineProps<{
  flatFolders: FlatFolderItem[]
  wordFolderId: (word: WordItem) => string | null
}>()

const emit = defineEmits<{
  created: [id: string]
}>()

/* ============ 弹窗：新建 / 编辑单词本 ============ */
const bookModal = reactive({
  open: false,
  editingId: '' as string,
  name: '',
  nameTouched: false,
  selectedFolderIds: [] as string[],
  error: '',
  saving: false
})

/* ============ 弹窗：删除单词本确认 ============ */
const deleteBookModal = reactive({
  open: false,
  book: null as Wordbook | null,
  deleting: false
})

const modalExpandedFolderIds = computed(() =>
  collectDescendantFolderIds(bookModal.selectedFolderIds, store.folders)
)

const modalSelectedSet = computed(() => new Set(bookModal.selectedFolderIds))

function isFolderInheritedInModal(folderId: string): boolean {
  return !modalSelectedSet.value.has(folderId) && modalExpandedFolderIds.value.has(folderId)
}

const modalSubfolderCount = computed(() => {
  let count = 0
  for (const id of modalExpandedFolderIds.value) {
    if (!modalSelectedSet.value.has(id)) count++
  }
  return count
})

const modalPreviewWordCount = computed(() => {
  const scope = modalExpandedFolderIds.value
  if (scope.size === 0 && !bookModal.editingId) return 0
  let count = 0
  for (const w of store.words) {
    const fid = props.wordFolderId(w)
    if ((fid && scope.has(fid)) || (bookModal.editingId && w.bookIds?.includes(bookModal.editingId))) {
      count++
    }
  }
  return count
})

function folderSubtreeStats(folderId: string): { docs: number; words: number } {
  const scope = collectDescendantFolderIds([folderId], store.folders)
  let docs = 0
  for (const d of store.docs) {
    if (scope.has(d.folderId)) docs++
  }
  let words = 0
  for (const w of store.words) {
    const fid = props.wordFolderId(w)
    if (fid && scope.has(fid)) words++
  }
  return { docs, words }
}

function toggleModalFolder(folderId: string): void {
  if (isFolderInheritedInModal(folderId)) return
  const current = new Set(bookModal.selectedFolderIds)
  if (current.has(folderId)) {
    current.delete(folderId)
  } else {
    current.add(folderId)
  }
  bookModal.selectedFolderIds = normalizeWordbookFolderIds([...current], store.folders)
  bookModal.error = ''
  if (!bookModal.editingId && !bookModal.nameTouched) {
    if (bookModal.selectedFolderIds.length === 1) {
      const f = store.folders.find((x) => x.id === bookModal.selectedFolderIds[0])
      if (f) bookModal.name = f.name
    } else if (bookModal.selectedFolderIds.length === 0) {
      bookModal.name = ''
    }
  }
}

function openCreate(): void {
  bookModal.editingId = ''
  bookModal.name = ''
  bookModal.nameTouched = false
  bookModal.selectedFolderIds = []
  bookModal.error = ''
  bookModal.saving = false
  bookModal.open = true
}

function openEdit(book: Wordbook): void {
  bookModal.editingId = book.id
  bookModal.name = book.name
  bookModal.nameTouched = true
  bookModal.selectedFolderIds = normalizeWordbookFolderIds(book.folderIds, store.folders)
  bookModal.error = ''
  bookModal.saving = false
  bookModal.open = true
}

function closeBookModal(): void {
  bookModal.open = false
}

async function saveBookModal(): Promise<void> {
  const name = bookModal.name.trim()
  if (!name) {
    bookModal.error = '请输入单词本名称'
    return
  }
  const folderIds = normalizeWordbookFolderIds(bookModal.selectedFolderIds, store.folders)
  if (folderIds.length === 0) {
    bookModal.error = '请至少选择一个文件夹（会自动收录其子文件夹下的单词）'
    return
  }
  bookModal.saving = true
  bookModal.error = ''
  try {
    if (bookModal.editingId) {
      store.wordbooks = await window.electronAPI.wordbooksUpdate({
        id: bookModal.editingId,
        name,
        folderIds
      })
      toast(`已更新单词本「${name}」`)
    } else {
      const created = await window.electronAPI.wordbooksCreate({ name, folderIds })
      store.wordbooks = await window.electronAPI.wordbooksList()
      emit('created', created.id)
      const count = getWordsForWordbook(created, store.words, store.docs, store.folders).length
      toast(`已创建单词本「${created.name}」（当前收录 ${count} 词）`)
    }
    bookModal.open = false
  } catch (err) {
    bookModal.error = err instanceof Error ? err.message : '保存失败'
  } finally {
    bookModal.saving = false
  }
}

function openDelete(book: Wordbook): void {
  deleteBookModal.book = book
  deleteBookModal.deleting = false
  deleteBookModal.open = true
}

async function executeDeleteBook(): Promise<void> {
  if (!deleteBookModal.book || deleteBookModal.deleting) return
  deleteBookModal.deleting = true
  const target = deleteBookModal.book
  try {
    store.wordbooks = await window.electronAPI.wordbooksRemove(target.id)
    store.words = await window.electronAPI.wordsList()
    deleteBookModal.open = false
    deleteBookModal.book = null
    toast(`已删除单词本「${target.name}」`)
  } catch (err) {
    toast(err instanceof Error ? err.message : '删除失败')
  } finally {
    deleteBookModal.deleting = false
  }
}

function isOpen(): boolean {
  return bookModal.open || deleteBookModal.open
}

function closeAll(): void {
  bookModal.open = false
  deleteBookModal.open = false
}

defineExpose({ openCreate, openEdit, openDelete, isOpen, closeAll })
</script>

<template>
  <!-- 弹窗 1：新建 / 编辑单词本 -->
  <Teleport to="body">
    <div v-if="bookModal.open" class="modal-backdrop" @mousedown.self="closeBookModal">
      <div class="modal-surface">
        <div class="modal-head">
          <span>{{ bookModal.editingId ? '编辑单词本' : '新建单词本' }}</span>
          <button class="btn btn-ghost btn-icon" @click="closeBookModal">
            <AppIcon name="close" :size="15" />
          </button>
        </div>
        <div class="modal-body">
          <label class="field-label">
            <span>单词本名称</span>
            <input
              v-model="bookModal.name"
              class="ui-input"
              type="text"
              placeholder="例如：机器学习论文、经济学核心词"
              @input="bookModal.nameTouched = true"
              @keydown.enter="saveBookModal"
            />
          </label>

          <div class="field-label">
            <span>选择收录文件夹</span>
            <small class="field-tip">所选文件夹及其全部子文件夹（含后续新建子目录）中的单词都会自动收录</small>
          </div>

          <div class="folder-picker">
            <label
              v-for="item in flatFolders"
              :key="item.folder.id"
              class="folder-pick-row"
              :class="{
                selected: modalSelectedSet.has(item.folder.id),
                inherited: isFolderInheritedInModal(item.folder.id)
              }"
              :style="{ paddingLeft: 12 + item.depth * 20 + 'px' }"
            >
              <input
                type="checkbox"
                :checked="modalSelectedSet.has(item.folder.id) || isFolderInheritedInModal(item.folder.id)"
                :disabled="isFolderInheritedInModal(item.folder.id)"
                @change="toggleModalFolder(item.folder.id)"
              />
              <span v-if="item.depth > 0" class="tree-branch">└</span>
              <AppIcon name="folder" :size="14" class="pick-folder-icon" />
              <span class="pick-name">{{ item.folder.name }}</span>
              <span v-if="isFolderInheritedInModal(item.folder.id)" class="pick-tag inherited-tag">
                已随上级收录
              </span>
              <span v-else-if="item.descendantIds.length > 0" class="pick-tag">
                含 {{ item.descendantIds.length }} 子目录
              </span>
              <span class="pick-stat">
                {{ folderSubtreeStats(item.folder.id).docs }} 篇 · {{ folderSubtreeStats(item.folder.id).words }} 词
              </span>
            </label>
          </div>

          <div class="modal-preview">
            已选 <b>{{ bookModal.selectedFolderIds.length }}</b> 个文件夹
            <template v-if="modalSubfolderCount > 0">
              （自动含 <b>{{ modalSubfolderCount }}</b> 个子目录）
            </template>
            ，当前将收录 <b>{{ modalPreviewWordCount }}</b> 个单词
          </div>

          <div v-if="bookModal.error" class="modal-error">{{ bookModal.error }}</div>
        </div>
        <div class="modal-foot">
          <button class="btn" @click="closeBookModal">取消</button>
          <button class="btn btn-primary" :disabled="bookModal.saving" @click="saveBookModal">
            {{ bookModal.saving ? '保存中…' : (bookModal.editingId ? '保存修改' : '创建单词本') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- 弹窗 2：删除单词本确认 -->
  <Teleport to="body">
    <div v-if="deleteBookModal.open && deleteBookModal.book" class="modal-backdrop" @mousedown.self="deleteBookModal.open = false">
      <div class="modal-surface modal-sm">
        <div class="modal-head">
          <span>删除单词本</span>
          <button class="btn btn-ghost btn-icon" @click="deleteBookModal.open = false">
            <AppIcon name="close" :size="15" />
          </button>
        </div>
        <div class="modal-body">
          <p class="confirm-text">
            确定删除单词本「<b>{{ deleteBookModal.book.name }}</b>」？<br />
            仅移除该单词本分组，不会删除其中的单词记录或文件夹文档。
          </p>
        </div>
        <div class="modal-foot">
          <button class="btn" @click="deleteBookModal.open = false">取消</button>
          <button class="btn btn-danger" :disabled="deleteBookModal.deleting" @click="executeDeleteBook">
            {{ deleteBookModal.deleting ? '删除中…' : '确认删除' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-head {
  padding: 15px 18px 15px 22px;
  border-bottom: 1px solid var(--border-subtle);
  font-weight: var(--weight-semibold);
  font-size: var(--text-md);
  line-height: var(--leading-snug);
  color: var(--ink-primary);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.modal-body {
  padding: 18px 22px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.modal-foot {
  padding: 13px 22px;
  border-top: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.field-label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  color: var(--ink-secondary);
}

.field-tip {
  font-weight: var(--weight-regular);
  color: var(--ink-muted);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
}

.folder-picker {
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  max-height: 240px;
  overflow-y: auto;
  padding: 6px 0;
  background: var(--bg-subtle);
}

.folder-pick-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  font-size: var(--text-sm);
  color: var(--ink-primary);
  cursor: pointer;
  user-select: none;
  transition: background 0.14s;
}

.folder-pick-row input[type='checkbox'] {
  accent-color: var(--accent);
}

.folder-pick-row:hover {
  background: var(--bg-hover);
}

.folder-pick-row.selected {
  background: var(--accent-soft);
  color: var(--accent-ink);
  font-weight: var(--weight-medium);
}

.folder-pick-row.inherited {
  background: var(--sage-soft);
  color: var(--ink-secondary);
  cursor: default;
}

.tree-branch {
  color: var(--ink-faint);
  font-size: var(--text-xs);
}

.pick-folder-icon {
  color: var(--ink-muted);
}

.folder-pick-row.selected .pick-folder-icon {
  color: var(--accent);
}

.pick-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pick-tag {
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  color: var(--accent-ink);
  background: var(--accent-soft);
  border-radius: 999px;
  padding: 1px 7px;
  flex-shrink: 0;
}

.pick-tag.inherited-tag {
  color: var(--sage);
  background: var(--sage-soft);
}

.pick-stat {
  margin-left: auto;
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
  flex-shrink: 0;
}

.modal-preview {
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--ink-secondary);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  padding: 9px 12px;
}

.modal-error {
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--danger);
  background: var(--danger-soft);
  border: 1px solid var(--danger-border);
  border-radius: var(--radius-sm);
  padding: 8px 11px;
}

.confirm-text {
  font-size: var(--text-base);
  line-height: var(--leading-relaxed);
  color: var(--ink-secondary);
}
</style>
