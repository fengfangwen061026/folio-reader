<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import type { Folder } from '@shared/types'
import { refreshFolders } from '@renderer/stores/app'
import AppIcon from '@renderer/components/AppIcon.vue'

const props = defineProps<{
  visibleCount: number
  selectedCount: number
  allVisibleSelected: boolean
  someVisibleSelected: boolean
  batchMoving: boolean
  quickTargetFolders: Folder[]
  alreadyAllInFolder: (folderId: string) => boolean
  isTargetFolderDisabled: (folderId: string) => boolean
  targetFolderTitle: (folder: { id: string; name: string }) => string
}>()

const emit = defineEmits<{
  toggleSelectAll: []
  clearSelection: []
  exitSelection: []
  moveToFolder: [folderId: string]
  createdAndMove: [folder: Folder]
  startCreate: []
}>()

const batchCreatingFolder = ref(false)
const batchNewFolderName = ref('')
const batchNewFolderError = ref('')
const batchNewFolderInputRef = ref<HTMLInputElement | null>(null)
const folderSubmitting = ref(false)

function errorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error) || !err.message) return fallback
  const cleaned = err.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '').trim()
  return cleaned || fallback
}

watch(
  () => props.selectedCount,
  (count) => {
    if (count === 0 && batchCreatingFolder.value) {
      cancelCreate()
    }
  }
)

async function startBatchCreateFolder(): Promise<void> {
  if (props.selectedCount === 0 || props.batchMoving || folderSubmitting.value) return
  emit('startCreate')
  batchCreatingFolder.value = true
  batchNewFolderName.value = ''
  batchNewFolderError.value = ''
  await nextTick()
  batchNewFolderInputRef.value?.focus()
}

function cancelCreate(): void {
  batchCreatingFolder.value = false
  batchNewFolderName.value = ''
  batchNewFolderError.value = ''
}

async function submitBatchCreateFolder(): Promise<void> {
  if (folderSubmitting.value || props.batchMoving) return
  const trimmed = batchNewFolderName.value.trim()
  if (!trimmed) {
    batchNewFolderError.value = '请输入文件夹名称'
    await nextTick()
    batchNewFolderInputRef.value?.focus()
    return
  }
  if (props.selectedCount === 0) {
    cancelCreate()
    return
  }
  folderSubmitting.value = true
  batchNewFolderError.value = ''
  let created: Folder | null = null
  try {
    created = await window.electronAPI.foldersCreate(trimmed)
    await refreshFolders()
    cancelCreate()
  } catch (e) {
    batchNewFolderError.value = errorMessage(e, '创建文件夹失败')
    await nextTick()
    batchNewFolderInputRef.value?.focus()
    return
  } finally {
    folderSubmitting.value = false
  }
  if (created) {
    emit('createdAndMove', created)
  }
}

function onBatchCreateKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    cancelCreate()
  } else if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault()
    void submitBatchCreateFolder()
  }
}

function dismissOnEscape(): boolean {
  if (!batchCreatingFolder.value) return false
  if (!folderSubmitting.value) cancelCreate()
  return true
}

defineExpose({ cancelCreate, dismissOnEscape })
</script>

<template>
  <div class="bulk-bar">
    <div class="bulk-top">
      <label
        class="bulk-select-all"
        :class="{ disabled: batchMoving }"
        :title="allVisibleSelected ? '一键取消全选当前列表' : '一键全选当前列表'"
      >
        <input
          type="checkbox"
          :checked="allVisibleSelected"
          :indeterminate.prop="someVisibleSelected"
          :disabled="batchMoving"
          @change="emit('toggleSelectAll')"
        />
        <span>{{ allVisibleSelected ? '全不选' : '全选' }}</span>
      </label>
      <span class="bulk-summary">
        <template v-if="selectedCount > 0">
          已选 <b>{{ selectedCount }}</b> / {{ visibleCount }} 个文件
        </template>
        <template v-else>
          点击下方文件即可勾选，支持 Shift 连选
        </template>
      </span>
      <div class="bulk-top-actions">
        <button
          v-if="someVisibleSelected"
          type="button"
          class="bulk-link-btn"
          :disabled="batchMoving"
          @click="emit('clearSelection')"
        >
          全不选
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :disabled="batchMoving"
          @click="emit('exitSelection')"
        >
          退出多选
        </button>
      </div>
    </div>

    <div class="bulk-targets">
      <span class="bulk-targets-label">一键加入文件夹：</span>
      <div class="bulk-folder-chips">
        <button
          v-for="f in quickTargetFolders"
          :key="f.id"
          type="button"
          class="folder-chip"
          :class="{ 'is-current': selectedCount > 0 && alreadyAllInFolder(f.id) }"
          :disabled="isTargetFolderDisabled(f.id)"
          :title="targetFolderTitle(f)"
          @click="emit('moveToFolder', f.id)"
        >
          <AppIcon name="folder" :size="12" class="chip-icon" />
          <span class="chip-name">{{ f.name }}</span>
          <span v-if="selectedCount > 0 && alreadyAllInFolder(f.id)" class="chip-tag">已在</span>
        </button>
        <button
          v-if="!batchCreatingFolder"
          type="button"
          class="folder-chip create-chip"
          :disabled="batchMoving || folderSubmitting || selectedCount === 0"
          :title="selectedCount === 0 ? '请先勾选文件' : '新建文件夹并将所选文件一键加入'"
          @click="startBatchCreateFolder"
        >
          ＋ 新建并加入
        </button>
      </div>
    </div>

    <div v-if="batchCreatingFolder" class="bulk-create-box">
      <div class="bulk-create-row">
        <input
          ref="batchNewFolderInputRef"
          v-model="batchNewFolderName"
          class="folder-input"
          maxlength="60"
          :disabled="folderSubmitting || batchMoving"
          placeholder="输入新文件夹名称，回车创建并一键加入…"
          @input="batchNewFolderError = ''"
          @keydown="onBatchCreateKeydown"
        />
        <button
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="folderSubmitting || batchMoving || selectedCount === 0"
          @click="submitBatchCreateFolder"
        >
          {{ folderSubmitting || batchMoving ? '处理中…' : `创建并加入 (${selectedCount})` }}
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :disabled="folderSubmitting || batchMoving"
          @click="cancelCreate"
        >
          取消
        </button>
      </div>
      <div v-if="batchNewFolderError" class="folder-error">{{ batchNewFolderError }}</div>
    </div>
  </div>
</template>

<style scoped>
.bulk-bar {
  padding: 10px 24px;
  background: var(--accent-soft);
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex-shrink: 0;
}

.bulk-top {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: var(--text-sm);
  color: var(--ink-secondary);
}

.bulk-select-all {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  font-weight: var(--weight-medium);
  color: var(--ink-primary);
  user-select: none;
}

.bulk-select-all input {
  width: 15px;
  height: 15px;
  accent-color: var(--accent);
  cursor: pointer;
}

.bulk-select-all.disabled {
  opacity: 0.55;
  cursor: default;
}

.bulk-select-all.disabled input {
  cursor: default;
}

.bulk-summary b {
  color: var(--accent-ink);
}

.bulk-top-actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.bulk-link-btn {
  border: none;
  background: none;
  color: var(--accent-ink);
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  cursor: pointer;
  padding: 2px 4px;
}

.bulk-link-btn:hover:not(:disabled) {
  text-decoration: underline;
}

.bulk-link-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.bulk-targets {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.bulk-targets-label {
  font-size: var(--text-xs);
  color: var(--ink-secondary);
  font-weight: var(--weight-medium);
  white-space: nowrap;
  padding-top: 4px;
}

.bulk-folder-chips {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 76px;
  overflow-y: auto;
}

.folder-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 180px;
  border: 1px solid var(--border-default);
  background: var(--bg-elevated);
  color: var(--ink-primary);
  border-radius: 999px;
  padding: 3px 10px;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}

.folder-chip:hover:not(:disabled) {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}

.folder-chip:disabled {
  opacity: 0.5;
  cursor: default;
}

.folder-chip.is-current {
  background: var(--bg-subtle);
  border-color: var(--border-subtle);
  color: var(--ink-muted);
}

.folder-chip.create-chip {
  border-style: dashed;
  border-color: var(--accent);
  color: var(--accent-ink);
  background: var(--bg-surface);
}

.folder-chip.create-chip:hover:not(:disabled) {
  border-style: solid;
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}

.chip-icon {
  flex-shrink: 0;
}

.chip-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chip-tag {
  flex-shrink: 0;
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  color: var(--ink-muted);
  background: var(--bg-recessed);
  border-radius: 999px;
  padding: 0 5px;
}

.bulk-create-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.bulk-create-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.folder-input {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--accent);
  border-radius: 6px;
  padding: 4px 8px;
  font-size: var(--text-sm);
  color: var(--ink-primary);
  background: var(--bg-surface);
  outline: none;
  box-shadow: 0 0 0 2px var(--accent-ring);
}

.folder-error {
  font-size: var(--text-xs);
  color: var(--danger);
  padding: 0 2px;
}
</style>
