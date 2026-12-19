<script setup lang="ts">
import { reactive } from 'vue'
import type { WordItem, Wordbook } from '@shared/types'
import { ROOT_FOLDER } from '@shared/types'
import {
  type DocFolderLookup,
  type FlatFolderItem,
  formatWordTime,
  getFolderPath
} from '@shared/wordbooks'
import { DICT } from '@renderer/data/dict'
import { store } from '@renderer/stores/app'
import { toast } from '@renderer/utils/toast'
import AppIcon from '@renderer/components/AppIcon.vue'

const props = defineProps<{
  flatFolders: FlatFolderItem[]
  docLookup: DocFolderLookup
  activeWordbook: Wordbook | null
  hasBoundFolders: boolean
  wordFolderId: (word: WordItem) => string | null
}>()

const wordModal = reactive({
  open: false,
  editingId: '' as string,
  linkedDocName: '' as string,
  word: '',
  phon: '',
  pos: '',
  def: '',
  eg: '',
  folderId: ROOT_FOLDER,
  known: false,
  lookingUp: false,
  saving: false,
  error: ''
})

function openAdd(defaultFolderId: string): void {
  wordModal.editingId = ''
  wordModal.linkedDocName = ''
  wordModal.word = ''
  wordModal.phon = ''
  wordModal.pos = ''
  wordModal.def = ''
  wordModal.eg = ''
  wordModal.folderId = defaultFolderId
  wordModal.known = false
  wordModal.lookingUp = false
  wordModal.saving = false
  wordModal.error = ''
  wordModal.open = true
}

function openEdit(item: WordItem): void {
  const linkedDoc = item.docId ? props.docLookup.byId.get(item.docId) : undefined
  wordModal.editingId = item.id
  wordModal.linkedDocName = linkedDoc ? linkedDoc.name : ''
  wordModal.word = item.word
  wordModal.phon = item.phon
  wordModal.pos = item.pos ?? ''
  wordModal.def = item.def
  wordModal.eg = item.eg
  wordModal.folderId = props.wordFolderId(item) ?? ROOT_FOLDER
  wordModal.known = Boolean(item.known)
  wordModal.lookingUp = false
  wordModal.saving = false
  wordModal.error = ''
  wordModal.open = true
}

function close(): void {
  wordModal.open = false
}

function isOpen(): boolean {
  return wordModal.open
}

async function lookupInWordModal(): Promise<void> {
  const cleanWord = wordModal.word.trim().toLowerCase()
  if (!cleanWord) {
    wordModal.error = '请先输入英文单词'
    return
  }
  wordModal.error = ''
  const dictHit = DICT[cleanWord]
  if (dictHit) {
    wordModal.phon = dictHit.phon
    wordModal.def = dictHit.def
    toast('已从本地词典补全释义')
    return
  }
  wordModal.lookingUp = true
  try {
    const folderName = getFolderPath(wordModal.folderId, store.folders) || props.activeWordbook?.name || '通用英文'
    const result = await window.electronAPI.lookupWord({
      word: cleanWord,
      context: {
        docTitle: props.activeWordbook?.name ?? '手动录入单词本',
        domain: folderName,
        terms: [],
        sentence: wordModal.eg.trim()
      }
    })
    wordModal.phon = result.phon || wordModal.phon
    wordModal.pos = result.pos || wordModal.pos
    wordModal.def = result.def || wordModal.def
    wordModal.eg = wordModal.eg || result.eg
    toast('已通过 LLM 补全释义')
  } catch (err) {
    wordModal.error = err instanceof Error ? `LLM 查询失败：${err.message}` : 'LLM 查询失败'
  } finally {
    wordModal.lookingUp = false
  }
}

async function saveWordModal(): Promise<void> {
  const cleanWord = wordModal.word.trim()
  if (!cleanWord) {
    wordModal.error = '请输入单词'
    return
  }
  wordModal.saving = true
  wordModal.error = ''
  try {
    if (wordModal.editingId) {
      store.words = await window.electronAPI.wordsUpdate({
        id: wordModal.editingId,
        word: cleanWord,
        phon: wordModal.phon.trim(),
        pos: wordModal.pos.trim(),
        def: wordModal.def.trim(),
        eg: wordModal.eg.trim(),
        known: wordModal.known,
        ...(!wordModal.linkedDocName ? { folderId: wordModal.folderId } : {})
      })
      toast(`已更新「${cleanWord}」`)
    } else {
      const now = Date.now()
      const folderPath = getFolderPath(wordModal.folderId, store.folders)
      const item: WordItem = {
        id: `w${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        word: cleanWord,
        phon: wordModal.phon.trim(),
        ...(wordModal.pos.trim() ? { pos: wordModal.pos.trim() } : {}),
        def: wordModal.def.trim(),
        src: folderPath ? `手动添加（${folderPath}）` : '手动添加',
        eg: wordModal.eg.trim(),
        time: formatWordTime(now),
        createdAt: now,
        folderId: wordModal.folderId,
        ...(props.activeWordbook && !props.hasBoundFolders ? { bookIds: [props.activeWordbook.id] } : {}),
        known: false
      }
      store.words = await window.electronAPI.wordsAdd(item)
      toast(`已添加「${cleanWord}」`)
    }
    wordModal.open = false
  } catch (err) {
    wordModal.error = err instanceof Error ? err.message : '保存失败'
  } finally {
    wordModal.saving = false
  }
}

defineExpose({ openAdd, openEdit, isOpen, close })
</script>

<template>
  <Teleport to="body">
    <div v-if="wordModal.open" class="modal-backdrop" @mousedown.self="close">
      <div class="modal-surface">
        <div class="modal-head">
          <span>{{ wordModal.editingId ? '编辑单词' : '手动添加单词' }}</span>
          <button class="btn btn-ghost btn-icon" @click="close">
            <AppIcon name="close" :size="15" />
          </button>
        </div>
        <div class="modal-body">
          <div class="word-input-row">
            <label class="field-label flex-1">
              <span>英文单词</span>
              <input
                v-model="wordModal.word"
                class="ui-input"
                type="text"
                placeholder="例如：transformer"
                @keydown.enter="saveWordModal"
              />
            </label>
            <button
              type="button"
              class="btn btn-subtle ai-fill-btn"
              :disabled="wordModal.lookingUp"
              @click="lookupInWordModal"
            >
              <AppIcon name="sparkle" :size="13" />
              <span>{{ wordModal.lookingUp ? '查询中…' : 'AI 查释义' }}</span>
            </button>
          </div>

          <div class="two-col">
            <label class="field-label">
              <span>词性</span>
              <input v-model="wordModal.pos" class="ui-input" type="text" placeholder="如 n. / v. / adj." />
            </label>
            <label class="field-label">
              <span>音标</span>
              <input v-model="wordModal.phon" class="ui-input" type="text" placeholder="如 /trænsˈfɔːrmər/" />
            </label>
          </div>

          <label class="field-label">
            <span>中文释义</span>
            <textarea v-model="wordModal.def" class="ui-textarea" rows="2" placeholder="输入释义或点击上方 AI 查释义" />
          </label>

          <label class="field-label">
            <span>例句</span>
            <textarea v-model="wordModal.eg" class="ui-textarea" rows="2" placeholder="可选：原句或例句" />
          </label>

          <label class="field-label">
            <span>所属文件夹</span>
            <template v-if="wordModal.linkedDocName">
              <div class="readonly-hint">
                跟随来源文档「{{ wordModal.linkedDocName }}」所在目录（{{ getFolderPath(wordModal.folderId, store.folders) || '未分类' }}）
              </div>
            </template>
            <select v-else v-model="wordModal.folderId" class="ui-select">
              <option v-for="item in flatFolders" :key="item.folder.id" :value="item.folder.id">
                {{ '　'.repeat(item.depth) }}{{ item.depth > 0 ? '└ ' : '' }}{{ item.folder.name }}
              </option>
            </select>
          </label>

          <label v-if="wordModal.editingId" class="checkbox-inline">
            <input v-model="wordModal.known" type="checkbox" />
            <span>标记为已掌握</span>
          </label>

          <div v-if="wordModal.error" class="modal-error">{{ wordModal.error }}</div>
        </div>
        <div class="modal-foot">
          <button class="btn" @click="close">取消</button>
          <button class="btn btn-primary" :disabled="wordModal.saving" @click="saveWordModal">
            {{ wordModal.saving ? '保存中…' : (wordModal.editingId ? '保存修改' : '加入单词本') }}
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

.modal-error {
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--danger);
  background: var(--danger-soft);
  border: 1px solid var(--danger-border);
  border-radius: var(--radius-sm);
  padding: 8px 11px;
}

.word-input-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.flex-1 {
  flex: 1;
}

.ai-fill-btn {
  height: 36px;
}

.two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.readonly-hint {
  font-size: var(--text-xs);
  font-weight: var(--weight-regular);
  line-height: var(--leading-normal);
  color: var(--ink-muted);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  padding: 8px 11px;
}

.checkbox-inline {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: var(--text-sm);
  color: var(--ink-primary);
  cursor: pointer;
}

.checkbox-inline input {
  accent-color: var(--accent);
}
</style>
