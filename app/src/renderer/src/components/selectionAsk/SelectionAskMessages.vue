<script setup lang="ts">
import { ref } from 'vue'

export interface SelectionAskDisplayMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  quote?: string
  error?: boolean
  needSettings?: boolean
}

defineProps<{
  messages: SelectionAskDisplayMessage[]
  quickPrompts: string[]
  pageLabel: string
  loading: boolean
  canRetryLast: boolean
}>()

const emit = defineEmits<{
  sendQuick: [prompt: string]
  retry: []
  openSettings: []
  copy: [content: string]
}>()

const chatEl = ref<HTMLElement | null>(null)

function scrollToBottom(): void {
  requestAnimationFrame(() => {
    if (chatEl.value) chatEl.value.scrollTop = chatEl.value.scrollHeight
  })
}

defineExpose({ scrollToBottom })
</script>

<template>
  <div ref="chatEl" class="ask-messages">
    <div v-if="messages.length === 0" class="ask-empty">
      <div class="empty-note">
        AI 会自动携带当前文件的<b>简介</b>、<b>内容类型定位</b>以及<b>{{ pageLabel }}</b>的整页正文作为背景上下文。
      </div>
      <div class="quick-list">
        <button
          v-for="q in quickPrompts"
          :key="q"
          type="button"
          class="quick-chip"
          :disabled="loading"
          @click="emit('sendQuick', q)"
        >
          {{ q }}
        </button>
      </div>
    </div>

    <div v-for="(m, idx) in messages" :key="m.id" class="msg-row" :class="m.role">
      <div class="msg-bubble" :class="[m.role, { err: m.error }]">
        <div v-if="m.quote" class="msg-quote">
          <span class="msg-quote-tag">引用</span>
          <span class="msg-quote-text">{{ m.quote }}</span>
        </div>
        <div class="msg-content">{{ m.content }}</div>
        <div v-if="m.role === 'assistant'" class="msg-actions">
          <template v-if="m.error">
            <button
              v-if="idx === messages.length - 1 && canRetryLast"
              type="button"
              class="msg-act-btn"
              @click="emit('retry')"
            >
              ↻ 重试
            </button>
            <button
              v-if="m.needSettings"
              type="button"
              class="msg-act-btn primary"
              @click="emit('openSettings')"
            >
              ⚙️ 前往设置 LLM
            </button>
          </template>
          <button v-else type="button" class="msg-act-btn" @click="emit('copy', m.content)">复制</button>
        </div>
      </div>
    </div>

    <div v-if="loading" class="msg-row assistant">
      <div class="msg-bubble assistant thinking">
        <span class="thinking-dot" aria-hidden="true" />
        <span>AI 正在结合文档定位与整页上下文思考…</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ask-messages {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: #fff;
}

.ask-empty {
  margin: auto 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.empty-note {
  font-size: var(--text-sm);
  line-height: var(--leading-relaxed);
  color: #475569;
  background: #f8fafc;
  border: 1px solid #e5edf7;
  border-radius: 10px;
  padding: 10px 12px;
}

.quick-list {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.quick-chip {
  border: 1px solid #dbe4f0;
  background: #fff;
  color: #1e40af;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  padding: 6px 11px;
  border-radius: 999px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.quick-chip:hover:not(:disabled) {
  background: #eff6ff;
  border-color: #93c5fd;
}

.quick-chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.msg-row {
  display: flex;
}

.msg-row.user {
  justify-content: flex-end;
}

.msg-row.assistant {
  justify-content: flex-start;
}

.msg-bubble {
  max-width: 90%;
  border-radius: 12px;
  padding: 10px 12px;
  font-size: var(--text-base);
  line-height: var(--leading-relaxed);
  word-break: break-word;
}

.msg-bubble.user {
  background: #2563eb;
  color: #fff;
  border-bottom-right-radius: 4px;
}

.msg-bubble.assistant {
  background: #f3f6fb;
  color: #1f2937;
  border: 1px solid #e6ecf5;
  border-bottom-left-radius: 4px;
}

.msg-bubble.assistant.err {
  background: #fef2f2;
  border-color: #fecaca;
  color: #991b1b;
}

.msg-bubble.thinking {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: #1d4ed8;
  font-size: var(--text-sm);
}

.thinking-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid #bfdbfe;
  border-top-color: #2563eb;
  animation: ask-spin 0.8s linear infinite;
  flex-shrink: 0;
}

@keyframes ask-spin {
  to {
    transform: rotate(360deg);
  }
}

.msg-quote {
  margin-bottom: 7px;
  padding: 6px 8px;
  border-left: 2.5px solid rgba(255, 255, 255, 0.72);
  background: rgba(255, 255, 255, 0.14);
  border-radius: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.msg-quote-tag {
  font-size: var(--text-2xs);
  opacity: 0.86;
  font-weight: var(--weight-semibold);
  letter-spacing: var(--tracking-wide);
}

.msg-quote-text {
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  white-space: pre-wrap;
  max-height: 76px;
  overflow-y: auto;
}

.msg-content {
  white-space: pre-wrap;
}

.msg-actions {
  margin-top: 7px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.msg-act-btn {
  border: none;
  background: transparent;
  color: #64748b;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 4px;
}

.msg-act-btn:hover {
  background: rgba(15, 23, 42, 0.06);
  color: #1e293b;
}

.msg-act-btn.primary {
  color: #1d4ed8;
  background: #eff6ff;
  padding: 3px 8px;
}

.msg-act-btn.primary:hover {
  background: #dbeafe;
}
</style>
