<script setup lang="ts">
import type { ResolvedSelectionContext } from '@shared/selectionAsk'

defineProps<{
  resolvedCtx: ResolvedSelectionContext
  showDetail: boolean
}>()

const emit = defineEmits<{
  'update:showDetail': [value: boolean]
}>()
</script>

<template>
  <div class="ask-ctx-strip">
    <div class="ctx-chips">
      <span class="ctx-chip" :title="'领域：' + resolvedCtx.domain">🧭 {{ resolvedCtx.domain }}</span>
      <span
        v-if="resolvedCtx.style && resolvedCtx.style !== '未标注'"
        class="ctx-chip"
        :title="'内容类型：' + resolvedCtx.style"
      >
        🏷 {{ resolvedCtx.style }}
      </span>
      <span class="ctx-chip page" :title="resolvedCtx.pageLabel">📄 {{ resolvedCtx.pageLabel }}</span>
    </div>
    <button
      type="button"
      class="ctx-toggle"
      @click="emit('update:showDetail', !showDetail)"
    >
      {{ showDetail ? '收起上下文 ▴' : '已携带上下文 ▾' }}
    </button>
  </div>

  <div v-if="showDetail" class="ask-ctx-drawer">
    <div class="ctx-row">
      <span class="ctx-label">文件简介</span>
      <span class="ctx-val">{{ resolvedCtx.summary || '文档定位简介未生成，将依据整页正文作答' }}</span>
    </div>
    <div class="ctx-row">
      <span class="ctx-label">类型定位</span>
      <span class="ctx-val">
        {{ resolvedCtx.domain }} · {{ resolvedCtx.style }}
        <template v-if="resolvedCtx.audience"> · 面向 {{ resolvedCtx.audience }}</template>
        · {{ resolvedCtx.formatLabel }}
      </span>
    </div>
    <div class="ctx-row page-preview-row">
      <span class="ctx-label">整页上下文（{{ resolvedCtx.pageLabel }}，{{ resolvedCtx.pageCharCount }} 字）</span>
      <div class="ctx-page-preview">{{ resolvedCtx.pageText || '（当前页暂无可提取正文）' }}</div>
    </div>
  </div>
</template>

<style scoped>
.ask-ctx-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 14px;
  background: #fafcff;
  border-bottom: 1px solid #edf2f7;
  flex-shrink: 0;
}

.ctx-chips {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  flex-wrap: wrap;
}

.ctx-chip {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  color: #475569;
  background: #eff4fb;
  border-radius: 999px;
  padding: 2px 8px;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ctx-chip.page {
  color: #1d4ed8;
  background: #e8f0fe;
}

.ctx-toggle {
  border: none;
  background: none;
  color: #2563eb;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  cursor: pointer;
  flex-shrink: 0;
  padding: 2px 4px;
}

.ctx-toggle:hover {
  text-decoration: underline;
}

.ask-ctx-drawer {
  padding: 10px 14px;
  background: #f8fafc;
  border-bottom: 1px solid #e5e7eb;
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: var(--text-xs);
  flex-shrink: 0;
}

.ctx-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ctx-label {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  letter-spacing: var(--tracking-wide);
  color: #64748b;
}

.ctx-val {
  color: #334155;
  line-height: var(--leading-normal);
}

.ctx-page-preview {
  max-height: 92px;
  overflow-y: auto;
  padding: 6px 8px;
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  color: #475569;
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
