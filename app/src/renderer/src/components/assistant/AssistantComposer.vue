<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import type { AssistantMode, AssistantScope } from '@shared/ipc'
import AppIcon from '@renderer/components/AppIcon.vue'

export interface AssistantQuickPrompt {
  label: string
  prompt: string
  mode?: AssistantMode
}

const props = defineProps<{
  quickPrompts: AssistantQuickPrompt[]
  loading: boolean
  isStreamingHere: boolean
  scopeType: AssistantScope['type']
  quotedText: string
}>()

const emit = defineEmits<{
  submit: [text: string]
  stop: []
  quickClick: [item: AssistantQuickPrompt]
  clearQuote: []
}>()

const inputEl = ref<HTMLTextAreaElement | null>(null)
const chatInput = ref('')

function resizeTextarea(): void {
  const el = inputEl.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(116, Math.max(36, el.scrollHeight))}px`
}

watch(chatInput, () => {
  void nextTick(resizeTextarea)
})

function focusInput(): void {
  void nextTick(() => inputEl.value?.focus())
}

async function clearInput(): Promise<void> {
  chatInput.value = ''
  await nextTick()
  resizeTextarea()
}

function onSendClick(): void {
  if (props.loading) {
    emit('stop')
    return
  }
  emit('submit', chatInput.value)
}

function onInputKeydown(e: KeyboardEvent): void {
  // 严格放行中文/日文等 IME 输入法选词回车
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    emit('submit', chatInput.value)
  }
}

defineExpose({ focusInput, clearInput })
</script>

<template>
  <div class="composer-dock">
    <!-- 自适应快捷指令 -->
    <div class="quick-row">
      <button
        v-for="item in quickPrompts"
        :key="item.label"
        type="button"
        class="quick-chip"
        :disabled="loading"
        @click="emit('quickClick', item)"
      >
        {{ item.label }}
      </button>
    </div>

    <!-- 统一编辑输入盒（内嵌引用条 + 多行输入 + 操作栏） -->
    <div class="composer-box" :class="{ disabled: loading }">
      <!-- 阅读器选中摘录引用条 -->
      <div v-if="quotedText" class="quote-strip">
        <AppIcon name="quote" :size="12" class="quote-icon" />
        <span class="quote-text">
          {{ quotedText.slice(0, 120) }}{{ quotedText.length > 120 ? '…' : '' }}
        </span>
        <button
          type="button"
          class="quote-clear"
          title="取消引用"
          aria-label="取消引用"
          @click="emit('clearQuote')"
        >
          <AppIcon name="close" :size="12" />
        </button>
      </div>

      <textarea
        ref="inputEl"
        v-model="chatInput"
        class="composer-textarea"
        rows="1"
        :disabled="loading"
        :placeholder="
          loading && !isStreamingHere
            ? '另一会话正在生成中，点击右侧「停止」可中止…'
            : scopeType === 'doc'
              ? '围绕本文档提问…'
              : '检索知识库或跨文档提问…'
        "
        @keydown="onInputKeydown"
      />

      <div class="composer-bar">
        <span class="composer-hint">
          {{ loading ? '正在生成回复…' : 'Enter 发送 · Shift+Enter 换行' }}
        </span>
        <button
          type="button"
          class="send-btn"
          :class="{ stop: loading }"
          :disabled="!loading && !chatInput.trim()"
          @click="onSendClick"
        >
          <AppIcon :name="loading ? 'stop' : 'send'" :size="12" />
          <span>{{ loading ? '停止' : '发送' }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.composer-dock {
  flex-shrink: 0;
  background: var(--bg-sidebar);
  border-top: 1px solid var(--border-subtle);
  padding: 10px 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.quick-row {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}

.quick-chip {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  border: 1px solid var(--border-subtle);
  color: var(--ink-secondary);
  background: var(--bg-elevated);
  padding: 4px 10px;
  border-radius: 999px;
  cursor: pointer;
  box-shadow: var(--shadow-xs);
  transition: background 0.15s var(--ease-out), border-color 0.15s var(--ease-out), color 0.15s var(--ease-out);
}

.quick-chip:hover:not(:disabled) {
  background: var(--accent-soft);
  border-color: var(--accent-ring);
  color: var(--accent-ink);
}

.quick-chip:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.composer-box {
  background: var(--bg-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  padding: 8px 9px 7px 11px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  box-shadow: var(--shadow-xs);
  transition: border-color 0.16s var(--ease-out), box-shadow 0.16s var(--ease-out), background 0.16s var(--ease-out);
}

.composer-box:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-ring);
}

.composer-box.disabled {
  background: var(--bg-subtle);
}

.quote-strip {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 8px;
  background: var(--accent-soft);
  border-left: 2.5px solid var(--accent);
  border-radius: 6px;
  font-size: var(--text-xs);
  line-height: var(--leading-snug);
  color: var(--accent-ink);
}

.quote-icon {
  flex-shrink: 0;
  color: var(--accent);
}

.quote-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quote-clear {
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--accent-ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.14s var(--ease-out);
}

.quote-clear:hover {
  background: var(--accent-soft-strong);
}

.composer-textarea {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--ink-primary);
  font-size: var(--text-sm);
  font-family: inherit;
  line-height: var(--leading-normal);
  outline: none;
  resize: none;
  min-height: 36px;
  max-height: 116px;
  overflow-y: auto;
}

.composer-textarea::placeholder {
  color: var(--ink-faint);
}

.composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.composer-hint {
  min-width: 0;
  font-size: var(--text-xs);
  color: var(--ink-faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.send-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 29px;
  padding: 0 11px;
  border: none;
  border-radius: 7px;
  background: var(--accent);
  color: var(--ink-inverse);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s var(--ease-out), opacity 0.15s var(--ease-out), transform 0.12s var(--ease-out);
}

.send-btn:hover:not(:disabled) {
  background: var(--accent-hover);
}

.send-btn:active:not(:disabled) {
  transform: translateY(0.5px);
}

.send-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.send-btn.stop {
  background: var(--danger);
  color: #fff;
}

.send-btn.stop:hover:not(:disabled) {
  background: var(--danger-hover);
}
</style>
