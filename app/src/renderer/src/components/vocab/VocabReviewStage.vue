<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { WordItem } from '@shared/types'
import { store } from '@renderer/stores/app'
import AppIcon from '@renderer/components/AppIcon.vue'

const props = defineProps<{
  sessionKey: number
  words: WordItem[]
  scopeLabel: string
  wordFolderPath: (word: WordItem) => string
}>()

const emit = defineEmits<{
  back: []
  restart: [reviewAll: boolean]
}>()

const queue = ref<WordItem[]>([])
const cardIdx = ref(0)
const flipped = ref(false)
const total = ref(0)
const rememberedIds = ref<Set<string>>(new Set())
const finished = ref(false)

const card = computed(() => queue.value[Math.min(cardIdx.value, Math.max(0, queue.value.length - 1))] ?? null)
const remaining = computed(() => Math.max(0, queue.value.length - cardIdx.value))
const reviewPct = computed(() =>
  total.value > 0 ? Math.min(100, Math.round((rememberedIds.value.size / total.value) * 100)) : 0
)

function initSession(): void {
  const shuffled = [...props.words]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }

  queue.value = shuffled
  total.value = shuffled.length
  cardIdx.value = 0
  rememberedIds.value = new Set()
  flipped.value = false
  finished.value = shuffled.length === 0
}

watch(() => props.sessionKey, initSession, { immediate: true })

function flip(): void {
  flipped.value = !flipped.value
}

async function mark(known: boolean): Promise<void> {
  const current = card.value
  if (!current || finished.value) return

  const nextCount = (current.reviewCount ?? 0) + 1
  const now = Date.now()
  if (known) {
    rememberedIds.value = new Set([...rememberedIds.value, current.id])
  } else {
    const insertAt = Math.min(queue.value.length, cardIdx.value + 3)
    queue.value.splice(insertAt, 0, { ...current, known: false, reviewCount: nextCount, lastReviewedAt: now })
  }

  cardIdx.value++
  flipped.value = false
  if (cardIdx.value >= queue.value.length) finished.value = true

  try {
    store.words = await window.electronAPI.wordsUpdate({
      id: current.id,
      known,
      reviewCount: nextCount,
      lastReviewedAt: now
    })
  } catch (err) {
    console.error('[vocab] 更新复习状态失败:', err)
  }
}

function handleKeyDown(e: KeyboardEvent): void {
  const tag = (e.target as HTMLElement | null)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return

  if (e.key === 'Escape') {
    emit('back')
    return
  }
  if (finished.value || !card.value) return
  if (e.code === 'Space' || e.key === 'Enter') {
    e.preventDefault()
    flip()
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    void mark(true)
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    void mark(false)
  }
}

defineExpose({ handleKeyDown })
</script>

<template>
  <div class="review-stage">
    <div class="review-header">
      <div class="review-meta-row">
        <span class="review-scope">{{ scopeLabel }}</span>
        <span class="review-nums">
          第 <b>{{ Math.min(cardIdx + 1, queue.length) }}</b> / {{ queue.length }} ·
          已记住 <b>{{ rememberedIds.size }}</b>/{{ total }} ·
          余 <b>{{ remaining }}</b>
        </span>
      </div>
      <div class="review-bar">
        <div class="review-bar-fill" :style="{ width: reviewPct + '%' }" />
      </div>
    </div>

    <div v-if="finished" class="review-done">
      <div class="done-badge">
        <AppIcon name="award" :size="32" :stroke-width="1.5" />
      </div>
      <h2 class="done-title">本轮复习完成</h2>
      <p class="done-stat">本轮掌握 {{ rememberedIds.size }} / {{ total }} 词，掌握记录已自动保存。</p>
      <div class="done-actions">
        <button class="btn" @click="emit('back')">返回词表</button>
        <button class="btn btn-primary" @click="emit('restart', false)">继续复习待掌握</button>
        <button class="btn" @click="emit('restart', true)">复习全部单词</button>
      </div>
    </div>

    <template v-else-if="card">
      <div class="card-deck-wrap">
        <div class="word-card" :class="{ flipped }" @click="flip">
          <div class="card-top-bar">
            <span v-if="wordFolderPath(card)" class="card-folder">
              <AppIcon name="folder" :size="11" />
              <span>{{ wordFolderPath(card) }}</span>
            </span>
            <span class="card-face-tag">{{ flipped ? '释义面' : '单词面' }}</span>
          </div>

          <div :key="card.id + '-' + flipped" class="card-center">
            <template v-if="!flipped">
              <div class="card-word" lang="en">{{ card.word }}</div>
              <div class="card-subline">
                <span v-if="card.pos" class="pos-tag">{{ card.pos }}</span>
                <span v-if="card.phon" class="card-phon">{{ card.phon }}</span>
              </div>
            </template>
            <template v-else>
              <div class="card-back-word">
                <b lang="en">{{ card.word }}</b>
                <span v-if="card.pos" class="pos-tag">{{ card.pos }}</span>
                <span v-if="card.phon" class="card-phon">{{ card.phon }}</span>
              </div>
              <div class="card-def" :class="{ compact: (card.def?.length ?? 0) > 36 }">
                {{ card.def || '（暂无释义，可返回词表补全）' }}
              </div>
              <blockquote v-if="card.eg" class="card-eg">“{{ card.eg }}”</blockquote>
              <div class="card-src">{{ card.src }}</div>
            </template>
          </div>

          <div class="card-footer-hint">
            点击卡片或按 <kbd>Space</kbd> 翻面
          </div>
        </div>
      </div>

      <div class="review-actions">
        <button class="rv-btn unknown" @click="mark(false)">
          <AppIcon name="close" :size="14" />
          <span>不认识</span>
          <kbd>←</kbd>
        </button>
        <button class="rv-btn flip" @click="flip">
          <AppIcon name="rotate" :size="14" />
          <span>{{ flipped ? '看单词' : '看释义' }}</span>
          <kbd>Space</kbd>
        </button>
        <button class="rv-btn known" @click="mark(true)">
          <AppIcon name="check" :size="14" />
          <span>认识</span>
          <kbd>→</kbd>
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.review-stage {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 32px 24px 40px;
  gap: 26px;
  overflow-y: auto;
  background: var(--bg-subtle);
}

.review-header {
  width: min(560px, 92%);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.review-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: var(--text-sm);
  color: var(--ink-muted);
  flex-wrap: wrap;
}

.review-scope {
  font-weight: var(--weight-semibold);
  color: var(--ink-secondary);
}

.review-nums {
  font-variant-numeric: tabular-nums;
}

.review-nums b {
  color: var(--ink-primary);
}

.review-bar {
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: var(--bg-recessed);
  overflow: hidden;
}

.review-bar-fill {
  height: 100%;
  background: var(--sage);
  border-radius: 999px;
  transition: width 0.3s var(--ease-out);
}

.card-deck-wrap {
  position: relative;
  width: min(560px, 92%);
  padding-bottom: 10px;
}

.card-deck-wrap::before,
.card-deck-wrap::after {
  content: '';
  position: absolute;
  left: 14px;
  right: 14px;
  bottom: 2px;
  height: 24px;
  border-radius: var(--radius-xl);
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  z-index: 0;
}

.card-deck-wrap::after {
  left: 28px;
  right: 28px;
  bottom: -4px;
  opacity: 0.65;
}

.word-card {
  position: relative;
  z-index: 1;
  width: 100%;
  min-height: 310px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-md);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 22px 32px 20px;
  cursor: pointer;
  user-select: none;
  transition: transform 0.2s var(--ease-out), box-shadow 0.2s var(--ease-out), border-color 0.2s;
}

.word-card:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-lg);
}

.word-card.flipped {
  border-color: var(--accent-ring);
}

.card-top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.card-folder {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  color: var(--accent-ink);
  background: var(--accent-soft);
  border-radius: 999px;
  padding: 3px 10px;
}

.card-face-tag {
  margin-left: auto;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  letter-spacing: var(--tracking-wide);
  color: var(--ink-faint);
}

.card-center {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px 0;
  text-align: center;
  animation: fade-slide-up 0.2s var(--ease-out);
}

.card-word {
  font-family: var(--font-en-serif);
  font-size: var(--text-display);
  font-weight: var(--weight-bold);
  line-height: var(--leading-tight);
  letter-spacing: var(--tracking-tight);
  color: var(--ink-primary);
}

.card-subline {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pos-tag {
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  letter-spacing: var(--tracking-wide);
  color: var(--accent-ink);
  background: var(--accent-soft);
  border-radius: 4px;
  padding: 1px 6px;
}

.card-phon {
  font-family: var(--font-phonetic);
  color: var(--ink-muted);
  font-size: var(--text-base);
}

.card-back-word {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: var(--text-lg);
  color: var(--ink-secondary);
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border-subtle);
}

.card-back-word b {
  font-family: var(--font-en-serif);
  color: var(--ink-primary);
  font-size: var(--text-xl);
  font-weight: var(--weight-bold);
}

.card-def {
  font-size: var(--text-xl);
  font-weight: var(--weight-medium);
  line-height: var(--leading-normal);
  color: var(--ink-primary);
  max-width: 460px;
  word-break: break-word;
}

.card-def.compact {
  font-size: var(--text-md);
  line-height: var(--leading-relaxed);
  text-align: left;
  max-height: 144px;
  overflow-y: auto;
  padding: 0 4px;
}

.card-eg {
  font-family: var(--font-ui);
  font-size: var(--text-sm);
  line-height: var(--leading-relaxed);
  color: var(--ink-secondary);
  padding: 8px 14px;
  border-left: 2px solid var(--border-strong);
  background: var(--bg-subtle);
  border-radius: 0 8px 8px 0;
  max-width: 460px;
  text-align: left;
  word-break: break-word;
}

.card-src {
  font-size: var(--text-xs);
  color: var(--ink-faint);
}

.card-footer-hint {
  text-align: center;
  font-size: var(--text-xs);
  color: var(--ink-faint);
}

kbd {
  display: inline-block;
  font-family: var(--font-mono);
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  padding: 1px 6px;
  border-radius: 5px;
  border: 1px solid var(--border-default);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  margin: 0 2px;
}

.review-actions {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  justify-content: center;
}

.rv-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  border: 1px solid var(--border-default);
  border-radius: 11px;
  padding: 10px 20px;
  font-size: var(--text-base);
  font-weight: var(--weight-semibold);
  cursor: pointer;
  transition: transform 0.14s, background 0.16s, border-color 0.16s, box-shadow 0.16s;
}

.rv-btn:active {
  transform: scale(0.97);
}

.rv-btn.unknown {
  background: var(--danger-soft);
  border-color: var(--danger-border);
  color: var(--danger);
}

.rv-btn.unknown:hover {
  background: var(--danger);
  border-color: transparent;
  color: #fff;
}

.rv-btn.unknown:hover kbd {
  background: rgba(255, 255, 255, 0.2);
  border-color: transparent;
  color: #fff;
}

.rv-btn.known {
  background: var(--sage-soft);
  border-color: var(--sage-border);
  color: var(--sage);
}

.rv-btn.known:hover {
  background: var(--sage);
  border-color: transparent;
  color: #fff;
}

.rv-btn.known:hover kbd {
  background: rgba(255, 255, 255, 0.2);
  border-color: transparent;
  color: #fff;
}

.rv-btn.flip {
  background: var(--bg-elevated);
  color: var(--ink-primary);
  box-shadow: var(--shadow-xs);
}

.rv-btn.flip:hover {
  border-color: var(--border-strong);
}

.review-done {
  margin-top: 16px;
  padding: 40px 36px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-sm);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  text-align: center;
}

.done-badge {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: var(--sage-soft);
  color: var(--sage);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.done-title {
  font-family: var(--font-display);
  font-size: var(--text-xl);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-tight);
  color: var(--ink-primary);
}

.done-stat {
  color: var(--ink-muted);
  font-size: var(--text-base);
  line-height: var(--leading-normal);
  margin-bottom: 6px;
}

.done-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  justify-content: center;
}
</style>
