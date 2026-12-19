<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { AssistantMessage, AssistantScope } from '@shared/ipc'
import type { DocMeta } from '@shared/types'
import { renderMarkdown } from '@renderer/utils/markdown'
import { toast } from '@renderer/utils/toast'
import AppIcon, { type IconName } from '@renderer/components/AppIcon.vue'

const props = defineProps<{
  messages: AssistantMessage[]
  isStreamingHere: boolean
  streamingText: string
  scopeType: AssistantScope['type']
  boundDoc: DocMeta | null
  totalDocsCount: number
  scopeDocsCount: number
}>()

const emit = defineEmits<{
  retry: []
  openSettings: []
  openDoc: [docId: string]
  switchToDoc: [docId: string]
}>()

const chatBox = ref<HTMLElement | null>(null)
const copiedMsgId = ref<string | null>(null)

const welcomeIcon = computed<IconName>(() => {
  if (props.totalDocsCount === 0) return 'book-open'
  if (props.scopeType === 'doc' && props.boundDoc) return 'doc'
  if (props.scopeType === 'folder') return 'folder-open'
  return 'layers'
})

function isNearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < 96
}

function scrollChat(force = false): void {
  requestAnimationFrame(() => {
    const el = chatBox.value
    if (!el) return
    if (force || isNearBottom(el)) {
      el.scrollTop = el.scrollHeight
    }
  })
}

watch(
  () => props.messages.length,
  () => scrollChat(true)
)

watch(
  () => props.streamingText,
  () => scrollChat(false)
)

async function copyMessage(content: string, id: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(content)
    copiedMsgId.value = id
    setTimeout(() => {
      if (copiedMsgId.value === id) copiedMsgId.value = null
    }, 1400)
  } catch {
    toast('复制失败')
  }
}

function isConfigError(msg: string): boolean {
  return /未配置|鉴权失败|401|403|404|Base URL/i.test(msg)
}

defineExpose({ scrollChat })
</script>

<template>
  <div ref="chatBox" class="chat">
    <!-- 空状态引导卡片（不进入对话历史，不会污染 LLM 上下文） -->
    <div v-if="messages.length === 0 && !isStreamingHere" class="welcome-card">
      <div class="wc-head">
        <span class="wc-emblem" aria-hidden="true">
          <AppIcon :name="welcomeIcon" :size="17" :stroke-width="1.5" />
        </span>
        <div class="wc-heading">
          <template v-if="totalDocsCount === 0">
            <div class="wc-title">知识库还是空的</div>
            <div class="wc-kicker">导入文档后即可检索与导读</div>
          </template>
          <template v-else-if="scopeType === 'doc' && boundDoc">
            <div class="wc-title" :title="boundDoc.name">{{ boundDoc.name }}</div>
            <span v-if="boundDoc.profile?.domain" class="wc-domain">
              <AppIcon name="compass" :size="11" />
              <span>{{ boundDoc.profile.domain }}</span>
            </span>
          </template>
          <template v-else>
            <div class="wc-title">
              {{ scopeType === 'folder' ? '文件夹知识库' : '全部知识库' }}
            </div>
            <div class="wc-kicker">当前覆盖 {{ scopeDocsCount }} 篇文档</div>
          </template>
        </div>
      </div>

      <template v-if="totalDocsCount === 0">
        <p class="wc-desc">
          先在书架导入 PDF、EPUB、Markdown 或 TXT 文档，我就可以基于文档定位和原文内容为你跨文档检索、答疑或逐节导读。
        </p>
      </template>
      <template v-else-if="scopeType === 'doc' && boundDoc">
        <p class="wc-desc">
          <template v-if="boundDoc.profile">
            {{ boundDoc.profile.summary || '已生成文档定位，可结合全文与当前阅读位置为你答疑或导读。' }}
          </template>
          <template v-else>
            文档定位尚未生成，将直接基于原文与译文段落为你作答（已读 {{ boundDoc.pct }}%）。
          </template>
        </p>
        <div class="wc-chips">
          <span class="wc-chip">共 {{ boundDoc.pairsCount }} 段</span>
          <span class="wc-chip">已读 {{ boundDoc.pct }}%</span>
          <span v-if="boundDoc.profile?.keyTerms?.length" class="wc-chip">
            术语 {{ boundDoc.profile.keyTerms.length }} 个
          </span>
        </div>
      </template>
      <template v-else>
        <p class="wc-desc">
          你可以跨文档搜索知识点、对比多篇文档观点、汇总核心术语，或在上方切换任意单篇文档进入 <b>doc-tutor</b> 逐节导读。
        </p>
      </template>
    </div>

    <!-- 历史消息 -->
    <article
      v-for="(m, i) in messages"
      :key="m.id ?? i"
      class="msg"
      :class="[m.role === 'user' ? 'me' : 'bot', { error: m.isError }]"
    >
      <template v-if="m.role === 'user'">
        <div class="user-text">{{ m.content }}</div>
      </template>
      <template v-else-if="m.isError">
        <div class="err-head">
          <AppIcon name="alert" :size="15" class="err-icon" />
          <div class="err-text">{{ m.content }}</div>
        </div>
        <div class="err-actions">
          <button type="button" class="err-btn" @click="emit('retry')">
            <AppIcon name="refresh" :size="12" />
            <span>重试</span>
          </button>
          <button
            v-if="isConfigError(m.content)"
            type="button"
            class="err-btn secondary"
            @click="emit('openSettings')"
          >
            <AppIcon name="settings" :size="12" />
            <span>前往设置</span>
          </button>
        </div>
      </template>
      <template v-else>
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div class="md-body" v-html="renderMarkdown(m.content)" />
        <div class="msg-foot">
          <span v-if="m.aborted" class="aborted-tag">已停止</span>
          <span v-if="m.sourceSummary" class="src">
            <AppIcon name="compass" :size="11" class="src-icon" />
            <span>{{ m.sourceSummary }}</span>
          </span>
          <button
            type="button"
            class="copy-btn"
            :class="{ copied: copiedMsgId === (m.id ?? String(i)) }"
            :title="copiedMsgId === (m.id ?? String(i)) ? '已复制' : '复制回答'"
            @click="copyMessage(m.content, m.id ?? String(i))"
          >
            <AppIcon :name="copiedMsgId === (m.id ?? String(i)) ? 'check' : 'copy'" :size="12" />
            <span>{{ copiedMsgId === (m.id ?? String(i)) ? '已复制' : '复制' }}</span>
          </button>
        </div>
        <div
          v-if="m.citations && m.citations.length > 0 && scopeType !== 'doc'"
          class="citation-row"
        >
          <button
            v-for="c in m.citations.slice(0, 4)"
            :key="c.docId"
            type="button"
            class="cite-chip"
            :title="`点击在阅读器中打开《${c.docName}》；右键切换助手到此文档`"
            @click="emit('openDoc', c.docId)"
            @contextmenu.prevent="emit('switchToDoc', c.docId)"
          >
            <AppIcon name="doc" :size="11" class="cite-icon" />
            <span class="cite-name">{{ c.docName }}</span>
          </button>
        </div>
      </template>
    </article>

    <!-- 流式回复中 -->
    <article v-if="isStreamingHere" class="msg bot streaming">
      <template v-if="streamingText">
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div class="md-body" v-html="renderMarkdown(streamingText)" />
        <span class="stream-cursor" aria-hidden="true" />
      </template>
      <div v-else class="thinking">
        <span class="thinking-spinner" aria-hidden="true" />
        <span>正在检索知识库并思考…</span>
      </div>
    </article>
  </div>
</template>

<style scoped>
.chat {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* Editorial Empty / Scope Welcome Card */
.welcome-card {
  background: var(--bg-surface);
  border: 1px dashed var(--border-default);
  border-radius: var(--radius-md);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.wc-head {
  display: flex;
  align-items: flex-start;
  gap: 11px;
}

.wc-emblem {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  color: var(--accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: var(--shadow-xs);
}

.wc-heading {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}

.wc-title {
  font-family: var(--font-display);
  font-size: var(--text-md);
  font-weight: var(--weight-semibold);
  color: var(--ink-primary);
  line-height: var(--leading-snug);
  word-break: break-word;
}

.wc-kicker {
  font-size: var(--text-xs);
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.wc-domain {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  color: var(--accent-ink);
  background: var(--accent-soft);
  padding: 1px 8px;
  border-radius: 999px;
}

.wc-desc {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-relaxed);
  color: var(--ink-secondary);
}

.wc-desc b {
  color: var(--ink-primary);
  font-weight: var(--weight-semibold);
}

.wc-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.wc-chip {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  font-variant-numeric: tabular-nums;
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  color: var(--ink-secondary);
  padding: 2px 8px;
  border-radius: 999px;
}

/* Message Cards */
.msg {
  max-width: 96%;
  font-size: var(--text-base);
  line-height: var(--leading-relaxed);
  word-break: break-word;
  animation: fade-slide-up 0.16s var(--ease-out);
}

.msg.bot {
  align-self: flex-start;
  padding: 12px 14px;
  border-radius: 13px 13px 13px 4px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  color: var(--ink-primary);
  box-shadow: var(--shadow-xs);
}

.msg.bot.error {
  background: var(--danger-soft);
  border-color: var(--danger-border);
  color: var(--danger);
  box-shadow: none;
}

.msg.me {
  align-self: flex-end;
  max-width: 88%;
  padding: 9px 13px;
  border-radius: 13px 13px 4px 13px;
  background: var(--accent);
  color: var(--ink-inverse);
  box-shadow: var(--shadow-xs);
}

.user-text {
  white-space: pre-wrap;
}

.err-head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.err-icon {
  flex-shrink: 0;
  margin-top: 2px;
}

.err-text {
  white-space: pre-wrap;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
}

.err-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.err-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid var(--danger-border);
  background: var(--bg-elevated);
  color: var(--danger);
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  padding: 4px 10px;
  border-radius: 7px;
  cursor: pointer;
  transition: background 0.15s var(--ease-out), border-color 0.15s var(--ease-out);
}

.err-btn:hover {
  background: var(--danger-soft);
  border-color: var(--danger);
}

.err-btn.secondary {
  border-color: var(--border-default);
  color: var(--ink-secondary);
}

.err-btn.secondary:hover {
  background: var(--bg-subtle);
  border-color: var(--border-strong);
  color: var(--ink-primary);
}

.msg-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 9px;
  padding-top: 7px;
  border-top: 1px solid var(--border-subtle);
}

.aborted-tag {
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  color: var(--amber);
  background: var(--amber-soft);
  border: 1px solid var(--amber-border);
  padding: 1px 6px;
  border-radius: 999px;
  flex-shrink: 0;
}

.src {
  flex: 1;
  min-width: 0;
  display: inline-flex;
  align-items: flex-start;
  gap: 4px;
  font-size: var(--text-xs);
  color: var(--ink-muted);
  line-height: var(--leading-snug);
}

.src-icon {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--ink-faint);
}

.copy-btn {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  background: transparent;
  color: var(--ink-muted);
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 5px;
  flex-shrink: 0;
  transition: background 0.14s var(--ease-out), color 0.14s var(--ease-out);
}

.copy-btn:hover {
  background: var(--bg-hover);
  color: var(--ink-primary);
}

.copy-btn.copied {
  color: var(--sage);
}

.citation-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 8px;
}

.cite-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--accent-ink);
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  padding: 3px 8px;
  border-radius: 6px;
  cursor: pointer;
  max-width: 100%;
  transition: background 0.14s var(--ease-out), border-color 0.14s var(--ease-out);
}

.cite-chip:hover {
  background: var(--accent-soft);
  border-color: var(--accent-ring);
}

.cite-icon {
  flex-shrink: 0;
  opacity: 0.8;
}

.cite-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.thinking {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ink-muted);
  font-size: var(--text-sm);
}

.thinking-spinner {
  width: 13px;
  height: 13px;
  border: 2px solid var(--accent-soft-strong);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 0.75s linear infinite;
  flex-shrink: 0;
}

.stream-cursor {
  display: inline-block;
  width: 6px;
  height: 13px;
  border-radius: 1px;
  background: var(--accent);
  vertical-align: -2px;
  margin-left: 3px;
  animation: blink 0.9s steps(2) infinite;
}

@keyframes blink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0;
  }
}

/* Markdown 渲染样式（适配 宣纸 / 羊皮 / 墨夜 三主题） */
.md-body :deep(h1),
.md-body :deep(h2) {
  font-family: var(--font-display);
  font-weight: var(--weight-semibold);
  letter-spacing: var(--tracking-snug);
  color: var(--ink-primary);
  margin: 10px 0 5px;
  line-height: var(--leading-snug);
}

.md-body :deep(h1) {
  font-size: var(--text-lg);
}

.md-body :deep(h2) {
  font-size: var(--text-md);
}

.md-body :deep(h3),
.md-body :deep(h4) {
  font-weight: var(--weight-semibold);
  color: var(--ink-primary);
  margin: 8px 0 4px;
  line-height: var(--leading-snug);
}

.md-body :deep(h3) {
  font-size: var(--text-base);
}

.md-body :deep(h4) {
  font-size: var(--text-sm);
}

.md-body :deep(h1:first-child),
.md-body :deep(h2:first-child),
.md-body :deep(h3:first-child),
.md-body :deep(h4:first-child) {
  margin-top: 0;
}

.md-body :deep(p) {
  margin: 0 0 7px;
}

.md-body :deep(p:last-child) {
  margin-bottom: 0;
}

.md-body :deep(strong) {
  font-weight: var(--weight-semibold);
  color: var(--ink-primary);
}

.md-body :deep(ul),
.md-body :deep(ol) {
  margin: 5px 0 7px 18px;
  padding: 0;
}

.md-body :deep(li) {
  margin-bottom: 3px;
}

.md-body :deep(blockquote) {
  margin: 7px 0;
  padding: 6px 11px;
  border-left: 2.5px solid var(--accent);
  background: var(--bg-subtle);
  border-radius: 0 var(--radius-xs) var(--radius-xs) 0;
  color: var(--ink-secondary);
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
}

.md-body :deep(code) {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  color: var(--ink-primary);
  padding: 1px 5px;
  border-radius: 5px;
}

.md-body :deep(pre.md-pre) {
  position: relative;
  margin: 7px 0;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-recessed);
  border: 1px solid var(--border-subtle);
  color: var(--ink-primary);
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
}

.md-body :deep(pre.md-pre code) {
  background: none;
  border: none;
  padding: 0;
  color: inherit;
  font-size: inherit;
}

.md-body :deep(.md-code-lang) {
  display: block;
  font-family: var(--font-mono);
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  letter-spacing: var(--tracking-wider);
  color: var(--ink-muted);
  margin-bottom: 5px;
  text-transform: uppercase;
}

.md-body :deep(hr) {
  border: none;
  border-top: 1px solid var(--border-subtle);
  margin: 9px 0;
}

.md-body :deep(.md-table-wrap) {
  overflow-x: auto;
  margin: 7px 0;
  border-radius: var(--radius-xs);
  border: 1px solid var(--border-subtle);
}

.md-body :deep(table) {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  background: var(--bg-surface);
}

.md-body :deep(th),
.md-body :deep(td) {
  border-bottom: 1px solid var(--border-subtle);
  border-right: 1px solid var(--border-subtle);
  padding: 5px 8px;
  text-align: left;
}

.md-body :deep(th:last-child),
.md-body :deep(td:last-child) {
  border-right: none;
}

.md-body :deep(tbody tr:last-child td) {
  border-bottom: none;
}

.md-body :deep(th) {
  background: var(--bg-subtle);
  font-weight: var(--weight-semibold);
  color: var(--ink-secondary);
}

.md-body :deep(.md-ref) {
  display: inline-block;
  font-family: var(--font-mono);
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  color: var(--accent-ink);
  background: var(--accent-soft);
  padding: 0 5px;
  border-radius: 4px;
  margin: 0 1px;
}

.md-body :deep(a) {
  color: var(--accent-ink);
  text-decoration: underline;
  text-underline-offset: 2px;
}
</style>
