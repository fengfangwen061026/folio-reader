<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { AssistantMode, AssistantScope } from '@shared/ipc'
import {
  assistantScopeKey,
  assistantState,
  cleanIpcError,
  clearAssistantSession,
  docMeta,
  getCurrentAssistantMessages,
  getCurrentAssistantProgress,
  initAssistant,
  removeAssistantQuestion,
  resetAssistantProgress,
  retryLastAssistantMessage,
  sendAssistantMessage,
  setAssistantScope,
  stopAssistantMessage,
  store,
  ui
} from '@renderer/stores/app'
import { toast } from '@renderer/utils/toast'
import AppIcon, { type IconName } from '@renderer/components/AppIcon.vue'
import AssistantProgressDrawer from '@renderer/components/assistant/AssistantProgressDrawer.vue'
import AssistantMessageList from '@renderer/components/assistant/AssistantMessageList.vue'
import AssistantComposer, { type AssistantQuickPrompt } from '@renderer/components/assistant/AssistantComposer.vue'

interface ConfirmAction {
  title: string
  message: string
  confirmText: string
  onConfirm: () => Promise<void>
}

const props = withDefaults(
  defineProps<{
    /** 书架当前选中的文件夹（可选，用于快捷展示） */
    activeFolderId?: string
    /** 是否显示关闭按钮（例如在阅读器侧栏中） */
    closable?: boolean
    /** 是否支持拖拽左边缘调整宽度 */
    resizable?: boolean
    /** 阅读器中选中的摘录文本 */
    quotedText?: string
  }>(),
  {
    activeFolderId: 'all',
    closable: false,
    resizable: true,
    quotedText: ''
  }
)

const emit = defineEmits<{
  close: []
  'open-doc': [docId: string]
  'clear-quote': []
}>()

const messageListRef = ref<InstanceType<typeof AssistantMessageList> | null>(null)
const composerRef = ref<InstanceType<typeof AssistantComposer> | null>(null)
const showProgressDrawer = ref(false)
const isResizing = ref(false)
const confirmDialog = ref<ConfirmAction | null>(null)
const confirmBusy = ref(false)

const currentScopeKey = computed(() => assistantScopeKey(assistantState.scope))
const messages = computed(() => getCurrentAssistantMessages())
const progress = computed(() => getCurrentAssistantProgress())
const isStreamingHere = computed(
  () => assistantState.loading && assistantState.loadingScopeKey === currentScopeKey.value
)

const boundDoc = computed(() =>
  assistantState.scope.type === 'doc' ? docMeta(assistantState.scope.docId) ?? null : null
)

const scopeIcon = computed<IconName>(() => {
  if (assistantState.scope.type === 'doc') return 'doc'
  if (assistantState.scope.type === 'folder') return 'folder-open'
  return 'layers'
})

const scopeBadgeLabel = computed(() => {
  if (assistantState.scope.type === 'doc') {
    return assistantState.mode === 'tutor' ? 'doc-tutor' : '单文档'
  }
  return '跨文档'
})

const scopeDocsCount = computed(() => {
  if (assistantState.scope.type === 'doc') return boundDoc.value ? 1 : 0
  if (assistantState.scope.type === 'folder') {
    const folderId = assistantState.scope.folderId
    return store.docs.filter((d) => d.folderId === folderId).length
  }
  return store.docs.length
})

const scopeSelectValue = computed({
  get(): string {
    const s = assistantState.scope
    if (s.type === 'doc') return `doc:${s.docId}`
    if (s.type === 'folder') return `folder:${s.folderId}`
    return 'all'
  },
  set(val: string) {
    if (val === 'all') {
      void setAssistantScope({ type: 'all' })
    } else if (val.startsWith('folder:')) {
      void setAssistantScope({ type: 'folder', folderId: val.slice(7) })
    } else if (val.startsWith('doc:')) {
      void setAssistantScope({ type: 'doc', docId: val.slice(4) })
    }
    showProgressDrawer.value = false
  }
})

function folderDocCount(folderId: string): number {
  return store.docs.filter((d) => d.folderId === folderId).length
}

const activeFolderObj = computed(() =>
  props.activeFolderId && props.activeFolderId !== 'all'
    ? store.folders.find((f) => f.id === props.activeFolderId) ?? null
    : null
)

const quickPrompts = computed<AssistantQuickPrompt[]>(() => {
  if (assistantState.scope.type === 'doc') {
    const hasStart = Boolean(progress.value?.nextStart)
    return [
      {
        label: hasStart ? '继续导读' : '开始导读',
        prompt: hasStart
          ? '请按当前导读进度继续讲解下一节，遵循 doc-tutor 协议。'
          : '请先简述这篇文档的整体结构，然后按 doc-tutor 协议开始第一节导读。',
        mode: 'tutor'
      },
      {
        label: '讲解当前位置',
        prompt: '请结合我当前的阅读位置，讲解这部分要回答什么问题、怎么做、以及为什么这样设计。',
        mode: 'tutor'
      },
      {
        label: '抽查我',
        prompt: '请根据当前文档已读内容，出 1 道聚焦核心原理与设计动机的检查题抽查我，等我回答后再点评。',
        mode: 'tutor'
      },
      {
        label: '汇总术语表',
        prompt: '请汇总这篇文档最重要的核心术语，每个术语用一句大白话解释并标出原文位置。',
        mode: 'qa'
      }
    ]
  }
  return [
    {
      label: '概览文档',
      prompt: '请概览当前范围内的所有文档，列出每篇的核心主题、定位和主要结论。'
    },
    {
      label: '跨文档对比',
      prompt: '请梳理当前范围内各文档之间的共同主题、互补之处与观点差异，并注明来源文档。'
    },
    {
      label: '推荐阅读顺序',
      prompt: '请根据这些文档的关联性和难度，为我推荐一条合理的阅读顺序并说明原因。'
    },
    {
      label: '汇总核心术语',
      prompt: '请汇总当前知识库中反复出现或最关键的核心术语，并注明各自出自哪篇文档。'
    }
  ]
})

watch(currentScopeKey, () => {
  messageListRef.value?.scrollChat(true)
})

function focusInput(): void {
  composerRef.value?.focusInput()
}

defineExpose({ focusInput })

async function submitText(raw: string, forceMode?: AssistantMode): Promise<void> {
  const trimmed = raw.trim()
  if (!trimmed || assistantState.loading) return

  let finalPrompt = trimmed
  if (props.quotedText.trim()) {
    finalPrompt = `【引用原文】\n> ${props.quotedText.trim().slice(0, 600)}\n\n${trimmed}`
    emit('clear-quote')
  }

  await composerRef.value?.clearInput()
  messageListRef.value?.scrollChat(true)
  await sendAssistantMessage(finalPrompt, forceMode ? { forceMode } : undefined)
  messageListRef.value?.scrollChat(true)
}

function onQuickClick(item: AssistantQuickPrompt): void {
  if (item.mode && assistantState.scope.type === 'doc') {
    assistantState.mode = item.mode
  }
  void submitText(item.prompt, item.mode)
}

function askQuestionItem(q: string): void {
  showProgressDrawer.value = false
  void submitText(`请帮我详细解答这个疑问：${q}`)
}

async function resolveQuestionItem(q: string): Promise<void> {
  await removeAssistantQuestion(q)
  toast('已标记该疑问为已解决')
}

function onClearChat(): void {
  if (messages.value.length === 0) return
  confirmDialog.value = {
    title: '清空当前对话',
    message: '清空当前范围的对话记录？单文档的导读进度与疑问清单会保留。',
    confirmText: '清空对话',
    onConfirm: async () => {
      await clearAssistantSession()
      toast('已清空当前对话')
    }
  }
}

function onResetProgress(): void {
  confirmDialog.value = {
    title: '重置导读进度',
    message: '确认重置当前文档的导读进度（已读章节、疑问清单、下次起点）？',
    confirmText: '重置进度',
    onConfirm: async () => {
      await resetAssistantProgress()
      showProgressDrawer.value = false
      toast('已重置导读进度')
    }
  }
}

function closeConfirmDialog(): void {
  if (confirmBusy.value) return
  confirmDialog.value = null
}

async function runConfirmDialog(): Promise<void> {
  if (!confirmDialog.value || confirmBusy.value) return
  const action = confirmDialog.value.onConfirm
  confirmBusy.value = true
  try {
    await action()
    confirmDialog.value = null
  } catch (err) {
    toast(cleanIpcError(err))
  } finally {
    confirmBusy.value = false
  }
}

function onGlobalKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && confirmDialog.value && !confirmBusy.value) {
    e.stopImmediatePropagation()
    confirmDialog.value = null
  }
}

function openSettings(): void {
  ui.activeView = 'settings'
}

function openCitationDoc(docId: string): void {
  if (!docMeta(docId)) return
  emit('open-doc', docId)
}

function switchToCitationDoc(docId: string): void {
  if (!docMeta(docId)) return
  void setAssistantScope({ type: 'doc', docId })
}

/* ============ 左侧边缘拖拽调宽 ============ */
let startX = 0
let startWidth = 360

function onResizeStart(e: MouseEvent): void {
  if (!props.resizable) return
  isResizing.value = true
  startX = e.clientX
  startWidth = assistantState.panelWidth
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('mousemove', onResizeMove)
  window.addEventListener('mouseup', onResizeEnd)
}

function onResizeMove(e: MouseEvent): void {
  if (!isResizing.value) return
  const delta = startX - e.clientX
  assistantState.panelWidth = Math.max(300, Math.min(560, startWidth + delta))
}

function onResizeEnd(): void {
  if (!isResizing.value) return
  isResizing.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
  window.removeEventListener('mousemove', onResizeMove)
  window.removeEventListener('mouseup', onResizeEnd)
}

function followActiveFolder(): void {
  if (activeFolderObj.value) {
    const scope: AssistantScope = { type: 'folder', folderId: activeFolderObj.value.id }
    void setAssistantScope(scope)
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onGlobalKeydown, true)
  await initAssistant()
  messageListRef.value?.scrollChat(true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown, true)
  onResizeEnd()
})
</script>

<template>
  <aside
    class="assistant-panel"
    :class="{ compact: closable, resizing: isResizing }"
    :style="resizable ? { width: assistantState.panelWidth + 'px' } : undefined"
  >
    <div v-if="resizable" class="resize-handle" title="拖拽调整宽度" @mousedown="onResizeStart" />

    <!-- 顶栏 -->
    <header class="assistant-head">
      <div class="head-title">
        <span class="assistant-emblem" aria-hidden="true">
          <AppIcon name="sparkle" :size="14" />
        </span>
        <span class="title-text">知识库助手</span>
        <span
          class="head-badge"
          :class="{ tutor: assistantState.scope.type === 'doc' && assistantState.mode === 'tutor' }"
        >
          {{ scopeBadgeLabel }}
        </span>
      </div>

      <div class="head-ops">
        <button
          v-if="messages.length > 0"
          type="button"
          class="btn btn-ghost btn-icon clear-btn"
          title="清空当前对话"
          aria-label="清空当前对话"
          @click="onClearChat"
        >
          <AppIcon name="trash" :size="14" />
        </button>
        <button
          v-if="closable"
          type="button"
          class="btn btn-ghost btn-icon"
          title="收起知识库助手"
          aria-label="收起知识库助手"
          @click="emit('close')"
        >
          <AppIcon name="close" :size="14" />
        </button>
      </div>
    </header>

    <!-- 作用范围 & 模式选择栏 -->
    <div class="scope-bar">
      <div class="scope-select-wrap">
        <AppIcon :name="scopeIcon" :size="13" class="scope-lead-icon" />
        <select
          v-model="scopeSelectValue"
          class="scope-select"
          aria-label="选择知识库助手作用范围"
          title="选择知识库助手作用范围"
        >
          <option value="all">全部知识库（{{ store.docs.length }} 篇）</option>
          <optgroup v-if="store.folders.length > 0" label="按文件夹">
            <option v-for="f in store.folders" :key="f.id" :value="'folder:' + f.id">
              {{ f.name }}（{{ folderDocCount(f.id) }} 篇）
            </option>
          </optgroup>
          <optgroup v-if="store.docs.length > 0" label="按单篇文档">
            <option v-for="d in store.docs" :key="d.id" :value="'doc:' + d.id">
              {{ d.name }}
            </option>
          </optgroup>
        </select>
        <AppIcon name="chevron-down" :size="13" class="scope-chevron" />
      </div>

      <div
        v-if="assistantState.scope.type === 'doc'"
        class="mode-switch"
        role="tablist"
        aria-label="单文档交互模式"
        title="切换单文档交互模式"
      >
        <button
          type="button"
          role="tab"
          :aria-selected="assistantState.mode === 'qa'"
          :class="{ active: assistantState.mode === 'qa' }"
          @click="assistantState.mode = 'qa'"
        >
          问答
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="assistantState.mode === 'tutor'"
          :class="{ active: assistantState.mode === 'tutor' }"
          @click="assistantState.mode = 'tutor'"
        >
          导读
        </button>
      </div>
      <button
        v-else-if="
          activeFolderObj &&
          (assistantState.scope.type !== 'folder' || assistantState.scope.folderId !== activeFolderObj.id)
        "
        type="button"
        class="btn btn-subtle btn-sm folder-sync-btn"
        :title="`切换至当前文件夹「${activeFolderObj.name}」`"
        @click="followActiveFolder"
      >
        <AppIcon name="folder" :size="12" />
        <span>当前目录</span>
      </button>
    </div>

    <!-- LLM 未配置提示 -->
    <div v-if="assistantState.llmReady === false" class="config-banner">
      <AppIcon name="alert" :size="14" class="banner-icon" />
      <span class="banner-text">尚未完成 LLM 配置，配置后即可对话</span>
      <button type="button" class="banner-btn" @click="openSettings">
        <span>去设置</span>
        <AppIcon name="arrow-right" :size="12" />
      </button>
    </div>

    <!-- 单文档导读进度栏 -->
    <AssistantProgressDrawer
      v-if="assistantState.scope.type === 'doc' && progress"
      v-model:open="showProgressDrawer"
      :progress="progress"
      @ask-question="askQuestionItem"
      @resolve-question="resolveQuestionItem"
      @reset-progress="onResetProgress"
    />

    <!-- 对话主区域 -->
    <AssistantMessageList
      ref="messageListRef"
      :messages="messages"
      :is-streaming-here="isStreamingHere"
      :streaming-text="assistantState.streamingText"
      :scope-type="assistantState.scope.type"
      :bound-doc="boundDoc"
      :total-docs-count="store.docs.length"
      :scope-docs-count="scopeDocsCount"
      @retry="retryLastAssistantMessage"
      @open-settings="openSettings"
      @open-doc="openCitationDoc"
      @switch-to-doc="switchToCitationDoc"
    />

    <!-- 快捷指令、引用条与输入框 -->
    <AssistantComposer
      ref="composerRef"
      :quick-prompts="quickPrompts"
      :loading="assistantState.loading"
      :is-streaming-here="isStreamingHere"
      :scope-type="assistantState.scope.type"
      :quoted-text="quotedText"
      @submit="submitText"
      @stop="stopAssistantMessage"
      @quick-click="onQuickClick"
      @clear-quote="emit('clear-quote')"
    />

    <Teleport to="body">
      <div v-if="confirmDialog" class="modal-backdrop" @click.self="closeConfirmDialog">
        <div class="modal-surface modal-sm" role="dialog" aria-modal="true" :aria-label="confirmDialog.title">
          <div class="dialog-body">
            <h3 class="dialog-title">{{ confirmDialog.title }}</h3>
            <p class="dialog-message">{{ confirmDialog.message }}</p>
          </div>
          <div class="dialog-actions">
            <button type="button" class="btn" :disabled="confirmBusy" @click="closeConfirmDialog">取消</button>
            <button type="button" class="btn btn-danger" :disabled="confirmBusy" @click="runConfirmDialog">
              {{ confirmBusy ? '处理中…' : confirmDialog.confirmText }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </aside>
</template>

<style scoped>
.assistant-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  width: 360px;
  min-width: 300px;
  min-height: 0;
  flex-shrink: 0;
  background: var(--bg-sidebar);
  border-left: 1px solid var(--border-subtle);
  color: var(--ink-primary);
}

.resize-handle {
  position: absolute;
  left: -3px;
  top: 0;
  bottom: 0;
  width: 6px;
  cursor: col-resize;
  z-index: 10;
}

.resize-handle::after {
  content: '';
  position: absolute;
  left: 2px;
  top: 0;
  bottom: 0;
  width: 2px;
  background: transparent;
  transition: background 0.16s var(--ease-out);
}

.resize-handle:hover::after,
.assistant-panel.resizing .resize-handle::after {
  background: var(--accent);
}

/* Header aligns with ShelfView .library-head (62px) and ReaderView .pane-head (50px) */
.assistant-head {
  height: 62px;
  padding: 0 14px 0 16px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}

.assistant-panel.compact .assistant-head {
  height: 50px;
  padding: 0 12px 0 14px;
}

.head-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.assistant-emblem {
  width: 26px;
  height: 26px;
  border-radius: 7px;
  background: var(--accent-soft);
  color: var(--accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.title-text {
  font-size: var(--text-base);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-snug);
  letter-spacing: var(--tracking-snug);
  color: var(--ink-primary);
  white-space: nowrap;
}

.head-badge {
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  color: var(--ink-muted);
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  padding: 1px 7px;
  border-radius: 999px;
  line-height: var(--leading-snug);
  flex-shrink: 0;
}

.head-badge.tutor {
  font-family: var(--font-mono);
  color: var(--accent-ink);
  background: var(--accent-soft);
  border-color: var(--accent-ring);
}

.head-ops {
  display: flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}

.clear-btn:hover {
  color: var(--danger);
  background: var(--danger-soft);
}

/* Scope & Mode Controls */
.scope-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-subtle);
  flex-shrink: 0;
}

.scope-select-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
}

.scope-lead-icon {
  position: absolute;
  left: 10px;
  color: var(--accent);
  pointer-events: none;
}

.scope-chevron {
  position: absolute;
  right: 9px;
  color: var(--ink-muted);
  pointer-events: none;
}

.scope-select {
  width: 100%;
  height: 32px;
  padding: 0 26px 0 30px;
  appearance: none;
  -webkit-appearance: none;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  color: var(--ink-primary);
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  outline: none;
  cursor: pointer;
  box-shadow: var(--shadow-xs);
  text-overflow: ellipsis;
  transition: border-color 0.16s var(--ease-out), box-shadow 0.16s var(--ease-out);
}

.scope-select:hover {
  border-color: var(--border-strong);
}

.scope-select:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-ring);
}

.scope-select option,
.scope-select optgroup {
  background: var(--bg-elevated);
  color: var(--ink-primary);
}

/* Segmented Mode Control (matches App / ReaderToolbar / SettingsView) */
.mode-switch {
  display: inline-flex;
  align-items: center;
  height: 32px;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--bg-recessed);
  border: 1px solid var(--border-subtle);
  flex-shrink: 0;
}

.mode-switch button {
  border: none;
  background: transparent;
  height: 26px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  color: var(--ink-secondary);
  cursor: pointer;
  transition: background 0.15s var(--ease-out), color 0.15s var(--ease-out), box-shadow 0.15s var(--ease-out);
}

.mode-switch button:hover:not(.active) {
  color: var(--ink-primary);
}

.mode-switch button.active {
  background: var(--bg-elevated);
  color: var(--ink-primary);
  font-weight: var(--weight-semibold);
  box-shadow: var(--shadow-xs);
}

.folder-sync-btn {
  height: 32px;
  padding: 0 10px;
  flex-shrink: 0;
}

/* LLM Unconfigured Notice */
.config-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 14px;
  background: var(--amber-soft);
  border-bottom: 1px solid var(--amber-border);
  color: var(--amber);
  font-size: var(--text-xs);
  line-height: var(--leading-snug);
  flex-shrink: 0;
}

.banner-icon {
  flex-shrink: 0;
}

.banner-text {
  flex: 1;
  min-width: 0;
}

.banner-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  border: 1px solid var(--amber-border);
  background: var(--bg-elevated);
  color: var(--amber);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  padding: 3px 9px;
  border-radius: 6px;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s var(--ease-out), border-color 0.15s var(--ease-out);
}

.banner-btn:hover {
  background: var(--amber-soft);
  border-color: var(--amber);
}

/* Confirm Modal */
.dialog-body {
  padding: 22px 22px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dialog-title {
  font-size: var(--text-md);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-snug);
  color: var(--ink-primary);
}

.dialog-message {
  font-size: var(--text-base);
  line-height: var(--leading-relaxed);
  color: var(--ink-secondary);
}

.dialog-actions {
  padding: 12px 22px 18px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
