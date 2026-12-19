<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'

const props = defineProps<{
  modelValue: string
  draftQuote: string
  quoteSourceBadge: string
  loading: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
  clearQuote: []
  submit: []
}>()

const inputEl = ref<HTMLTextAreaElement | null>(null)

function focusInput(): void {
  inputEl.value?.focus()
}

function autoResizeTextarea(): void {
  const el = inputEl.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(120, Math.max(44, el.scrollHeight))}px`
}

watch(
  () => props.modelValue,
  () => {
    void nextTick(autoResizeTextarea)
  }
)

function onInput(e: Event): void {
  emit('update:modelValue', (e.target as HTMLTextAreaElement).value)
  autoResizeTextarea()
}

function onInputKeydown(e: KeyboardEvent): void {
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    emit('submit')
  }
}

defineExpose({ focusInput })
</script>

<template>
  <div class="ask-footer">
    <div class="ask-composer">
      <div v-if="draftQuote" class="composer-quote">
        <div class="cq-head">
          <span class="cq-tag">❝ 引用</span>
          <span class="cq-meta">{{ quoteSourceBadge }}</span>
          <button
            type="button"
            class="cq-clear"
            title="移除这条引用"
            @click="emit('clearQuote')"
          >
            ✕
          </button>
        </div>
        <div class="cq-text">{{ draftQuote }}</div>
      </div>

      <textarea
        ref="inputEl"
        :value="modelValue"
        class="composer-textarea"
        rows="2"
        :disabled="loading"
        :placeholder="
          draftQuote
            ? '针对上方引用输入你想问的问题…（Enter 发送，Shift+Enter 换行）'
            : '输入追问内容，或在阅读器中划选新文字加入引用…'
        "
        @input="onInput"
        @keydown="onInputKeydown"
      />

      <div class="composer-bar">
        <span class="composer-hint">已自动附带简介 · 定位 · 整页上下文</span>
        <button
          type="button"
          class="send-btn"
          :disabled="loading || !modelValue.trim()"
          @click="emit('submit')"
        >
          {{ loading ? '思考中…' : '发送' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ask-footer {
  padding: 10px 12px 12px;
  background: #f8fafc;
  border-top: 1px solid #e5ebf4;
  flex-shrink: 0;
}

/* 统一输入盒：上方内嵌引用，下方输入询问内容 */
.ask-composer {
  background: #fff;
  border: 1.5px solid #cbd5e1;
  border-radius: 11px;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: border-color 0.15s, box-shadow 0.15s;
}

.ask-composer:focus-within {
  border-color: #2563eb;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
}

.composer-quote {
  background: #f0f6ff;
  border-left: 3px solid #2563eb;
  border-radius: 7px;
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.cq-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-xs);
}

.cq-tag {
  color: #1d4ed8;
  font-weight: var(--weight-semibold);
}

.cq-meta {
  color: #64748b;
  font-size: var(--text-xs);
}

.cq-clear {
  margin-left: auto;
  border: none;
  background: none;
  color: #94a3b8;
  cursor: pointer;
  font-size: var(--text-xs);
  padding: 0 4px;
  border-radius: 4px;
}

.cq-clear:hover {
  color: #334155;
  background: rgba(15, 23, 42, 0.06);
}

.cq-text {
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: #1e293b;
  max-height: 76px;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.composer-textarea {
  width: 100%;
  border: none;
  outline: none;
  resize: none;
  font-family: inherit;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: #111827;
  background: transparent;
  min-height: 44px;
  max-height: 120px;
}

.composer-textarea::placeholder {
  color: #94a3b8;
}

.composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
}

.composer-hint {
  font-size: var(--text-xs);
  color: #94a3b8;
}

.send-btn {
  border: none;
  background: #2563eb;
  color: #fff;
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  padding: 5px 14px;
  border-radius: 8px;
  cursor: pointer;
  transition: background 0.15s;
}

.send-btn:hover:not(:disabled) {
  background: #1d4ed8;
}

.send-btn:disabled {
  background: #93c5fd;
  cursor: not-allowed;
}
</style>
