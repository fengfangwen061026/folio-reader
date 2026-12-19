<script setup lang="ts">
import { ref } from 'vue'
import AppIcon from '@renderer/components/AppIcon.vue'
import { prefs, THEME_META, type AppTheme, type ReaderLeading } from '@renderer/stores/preferences'

defineProps<{
  docName: string
  domain: string
  translatedCount: number
  pairsCount: number
  pct: number
  isPdf: boolean
  canInplace: boolean
  viewMode: 'inplace' | 'orig' | 'dual'
  showAssistant: boolean
  askFloatOpen: boolean
  vocabLabel: string
  docWordCount: number
  totalWordCount: number
}>()

const emit = defineEmits<{
  back: []
  continueTranslate: []
  'update:viewMode': [mode: 'inplace' | 'orig' | 'dual']
  toggleAssistant: []
  quickLookup: [payload: { word: string; rect: DOMRect }]
  toggleAsk: []
  openVocab: []
}>()

const quickLookupOpen = ref(false)
const quickLookupText = ref('')
const quickLookupBtn = ref<HTMLElement | null>(null)
const typographyOpen = ref(false)
const guideOpen = ref(false)

const THEME_OPTIONS: AppTheme[] = ['paper', 'sepia', 'ink']
const LEADING_OPTIONS: { value: ReaderLeading; label: string }[] = [
  { value: 'compact', label: '紧凑' },
  { value: 'normal', label: '舒适' },
  { value: 'relaxed', label: '宽松' }
]

function stepFontSize(delta: number): void {
  prefs.readerFontSize = Math.min(22, Math.max(14, prefs.readerFontSize + delta))
}

function submitQuickLookup(): void {
  const raw = quickLookupText.value.trim()
  if (!raw) return
  const rect = quickLookupBtn.value?.getBoundingClientRect() ?? new DOMRect(window.innerWidth - 360, 102, 1, 1)
  quickLookupText.value = ''
  quickLookupOpen.value = false
  emit('quickLookup', { word: raw, rect })
}

function toggleTypography(): void {
  guideOpen.value = false
  typographyOpen.value = !typographyOpen.value
}

function toggleGuide(): void {
  typographyOpen.value = false
  guideOpen.value = !guideOpen.value
}

function dismissOnEscape(): boolean {
  if (quickLookupOpen.value) {
    quickLookupOpen.value = false
    return true
  }
  if (typographyOpen.value || guideOpen.value) {
    typographyOpen.value = false
    guideOpen.value = false
    return true
  }
  return false
}

function handleOutsideMouseDown(target: HTMLElement | null): void {
  if (typographyOpen.value && !target?.closest('.popover-anchor-typo')) {
    typographyOpen.value = false
  }
  if (guideOpen.value && !target?.closest('.popover-anchor-guide')) {
    guideOpen.value = false
  }
}

defineExpose({ dismissOnEscape, handleOutsideMouseDown })
</script>

<template>
  <div class="reader-top">
    <div class="reader-top-left">
      <button class="btn btn-ghost btn-sm back-btn" @click="emit('back')">
        <AppIcon name="arrow-left" :size="14" />
        <span>书架</span>
      </button>

      <span class="top-divider" />

      <span class="reader-title" :title="docName">{{ docName }}</span>
      <span v-if="domain" class="domain-chip">
        <AppIcon name="compass" :size="11" />
        <span>{{ domain }}</span>
      </span>
      <span v-if="pairsCount > 0 && translatedCount < pairsCount" class="pending-tag">
        译文 {{ translatedCount }}/{{ pairsCount }}
      </span>
      <span class="reader-pct">{{ pct }}%</span>
    </div>

    <div class="reader-actions">
      <button
        v-if="pairsCount > 0 && translatedCount < pairsCount"
        class="btn btn-sm warn-pill"
        @click="emit('continueTranslate')"
      >
        <AppIcon name="refresh" :size="12" />
        <span>继续翻译</span>
      </button>

      <div v-if="canInplace" class="mode-switch" role="tablist" aria-label="PDF 视图模式">
        <button :class="{ on: viewMode === 'dual' }" @click="emit('update:viewMode', 'dual')">双栏对照</button>
        <button :class="{ on: viewMode === 'inplace' }" @click="emit('update:viewMode', 'inplace')">原位译文</button>
        <button :class="{ on: viewMode === 'orig' }" @click="emit('update:viewMode', 'orig')">原版 PDF</button>
      </div>

      <button
        class="btn btn-sm"
        :class="showAssistant ? 'btn-subtle' : 'btn-ghost'"
        :title="showAssistant ? '收起知识库助手' : '展开知识库助手'"
        @click="emit('toggleAssistant')"
      >
        <AppIcon name="sparkle" :size="14" />
        <span>助手</span>
      </button>

      <div v-if="quickLookupOpen" class="quick-lookup" @click.stop>
        <AppIcon name="search" :size="13" class="ql-icon" />
        <input
          v-model="quickLookupText"
          placeholder="输入英文单词回车查词"
          autofocus
          @keydown.enter="submitQuickLookup"
        />
        <button class="btn btn-primary btn-sm" @click="submitQuickLookup">查词</button>
        <button class="btn btn-ghost btn-icon" title="关闭" @click="quickLookupOpen = false">
          <AppIcon name="close" :size="13" />
        </button>
      </div>
      <button
        v-else
        ref="quickLookupBtn"
        class="btn btn-sm"
        title="手动输入英文单词并收录到当前文档所属文件夹"
        @click="quickLookupOpen = true"
      >
        <AppIcon name="search" :size="13" />
        <span>查词</span>
      </button>

      <button
        class="btn btn-sm"
        :class="{ 'btn-subtle': askFloatOpen }"
        title="划词问 AI（自动携带当前文件简介、内容类型定位与整页上下文）"
        @mousedown.prevent
        @click="emit('toggleAsk')"
      >
        <AppIcon name="sparkle" :size="13" />
        <span>问 AI</span>
      </button>

      <!-- 排版与阅读主题浮层 -->
      <div class="popover-anchor popover-anchor-typo">
        <button
          class="btn btn-sm"
          :class="{ 'btn-subtle': typographyOpen }"
          title="版式与主题设置"
          @click="toggleTypography"
        >
          <AppIcon name="type" :size="13" />
          <span>版式</span>
        </button>

        <div v-if="typographyOpen" class="reader-popover typo-popover" @click.stop>
          <div class="pop-section">
            <div class="pop-label">阅读纸色</div>
            <div class="theme-chip-row">
              <button
                v-for="t in THEME_OPTIONS"
                :key="t"
                type="button"
                class="theme-chip"
                :class="{ active: prefs.theme === t }"
                @click="prefs.theme = t"
              >
                <span class="swatch" :style="{ background: THEME_META[t].surface, borderColor: THEME_META[t].ink }" />
                <span>{{ THEME_META[t].name }}</span>
              </button>
            </div>
          </div>

          <template v-if="!isPdf">
            <div class="pop-section">
              <div class="pop-label">字体风格</div>
              <div class="seg-row">
                <button
                  type="button"
                  class="font-opt-editorial"
                  :class="{ active: prefs.readerFontStyle === 'editorial' }"
                  @click="prefs.readerFontStyle = 'editorial'"
                >
                  典雅衬线
                </button>
                <button
                  type="button"
                  class="font-opt-sans"
                  :class="{ active: prefs.readerFontStyle === 'sans' }"
                  @click="prefs.readerFontStyle = 'sans'"
                >
                  现代无衬线
                </button>
              </div>
            </div>

            <div class="pop-section">
              <div class="pop-label-row">
                <span class="pop-label">正文字号</span>
                <span class="pop-val">{{ prefs.readerFontSize }}px</span>
              </div>
              <div class="size-stepper">
                <button type="button" :disabled="prefs.readerFontSize <= 14" @click="stepFontSize(-1)">A-</button>
                <input
                  v-model.number="prefs.readerFontSize"
                  type="range"
                  min="14"
                  max="22"
                  step="1"
                />
                <button type="button" :disabled="prefs.readerFontSize >= 22" @click="stepFontSize(1)">A+</button>
              </div>
            </div>

            <div class="pop-section">
              <div class="pop-label">行距呼吸</div>
              <div class="seg-row">
                <button
                  v-for="opt in LEADING_OPTIONS"
                  :key="opt.value"
                  type="button"
                  :class="{ active: prefs.readerLeading === opt.value }"
                  @click="prefs.readerLeading = opt.value"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>

      <!-- 交互提示浮层 -->
      <div class="popover-anchor popover-anchor-guide">
        <button
          class="btn btn-ghost btn-icon"
          :class="{ 'btn-subtle': guideOpen }"
          title="阅读与查词说明"
          @click="toggleGuide"
        >
          <AppIcon name="help" :size="15" />
        </button>

        <div v-if="guideOpen" class="reader-popover guide-popover" @click.stop>
          <div class="guide-title">{{ isPdf ? 'PDF 双语阅读指南' : '双栏精读手势指南' }}</div>
          <ul v-if="isPdf" class="guide-list">
            <li><b>划词问 AI：</b>划选任意原文或译文即可弹出「问 AI」悬浮窗，自动附带文档简介与整页上下文。</li>
            <li><b>原位排版：</b>完整保留原 PDF 插图与坐标，扫描页经 OCR 重建后按原字号与行距放回译文。</li>
            <li><b>选段取词：</b>点击页面中任意段落，底部会展开英文原段，点击单词即可语境查词并收录。</li>
            <li><b>同步滚屏：</b>双栏模式下滚动任一侧，另一侧自动对齐。</li>
          </ul>
          <ul v-else class="guide-list">
            <li><b>划词问 AI：</b>划选任意文字弹出「问 AI」悬浮窗，自动携带文档简介、定位与整页上下文。</li>
            <li><b>语境查词：</b>在左栏双击或触控板重按（Force Click）任意英文词，自动结合文档定位释义并入本。</li>
            <li><b>逐句联动：</b>在左栏划选句子，右栏对应句自动柔和强调。</li>
            <li><b>段落锚点：</b>滚动任意一栏，另一栏按当前阅读中线平滑对齐。</li>
            <li><b>单段重译：</b>悬停左栏段落右上角可单独重新翻译该段。</li>
          </ul>
        </div>
      </div>

      <button class="btn btn-sm vocab-pill" @click="emit('openVocab')">
        <AppIcon name="vocab" :size="13" />
        <span>{{ vocabLabel }}</span>
        <span class="vocab-ratio">{{ docWordCount }}/{{ totalWordCount }}</span>
      </button>
    </div>

    <!-- 极细阅读进度线 -->
    <div class="reading-rail">
      <div class="reading-rail-fill" :style="{ width: pct + '%' }" />
    </div>
  </div>
</template>

<style scoped>
.reader-top {
  position: relative;
  height: 48px;
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  gap: 14px;
  flex-shrink: 0;
  z-index: 30;
}

.reader-top-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}

.back-btn {
  padding-left: 7px;
  padding-right: 10px;
  color: var(--ink-secondary);
}

.top-divider {
  width: 1px;
  height: 16px;
  background: var(--border-default);
  flex-shrink: 0;
}

.reader-title {
  font-size: var(--text-base);
  font-weight: var(--weight-semibold);
  letter-spacing: var(--tracking-snug);
  color: var(--ink-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.domain-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  color: var(--accent-ink);
  background: var(--accent-soft);
  padding: 2px 8px;
  border-radius: 999px;
  flex-shrink: 0;
}

.pending-tag {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  font-variant-numeric: tabular-nums;
  color: var(--amber);
  background: var(--amber-soft);
  border-radius: 999px;
  padding: 2px 8px;
  flex-shrink: 0;
}

.reader-pct {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
  flex-shrink: 0;
}

.reader-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
}

.warn-pill {
  color: var(--amber);
  background: var(--amber-soft);
  border-color: var(--amber-border);
}

.vocab-pill {
  gap: 6px;
}

.vocab-ratio {
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

/* Hairline Progress Rail */
.reading-rail {
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  background: transparent;
  pointer-events: none;
}

.reading-rail-fill {
  height: 100%;
  background: var(--accent);
  opacity: 0.65;
  transition: width 0.25s var(--ease-out);
}

/* PDF Segmented Mode Control */
.mode-switch {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 8px;
  background: var(--bg-recessed);
  border: 1px solid var(--border-subtle);
}

.mode-switch button {
  border: none;
  background: transparent;
  padding: 4px 10px;
  border-radius: 6px;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  color: var(--ink-secondary);
  cursor: pointer;
  transition: background 0.15s, color 0.15s, box-shadow 0.15s;
}

.mode-switch button:hover:not(.on) {
  color: var(--ink-primary);
}

.mode-switch button.on {
  background: var(--bg-elevated);
  color: var(--ink-primary);
  font-weight: var(--weight-semibold);
  box-shadow: var(--shadow-xs);
}

/* Inline Quick Lookup */
.quick-lookup {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--bg-elevated);
  border: 1px solid var(--accent);
  border-radius: 8px;
  padding: 2px 3px 2px 8px;
  box-shadow: 0 0 0 3px var(--accent-ring);
}

.ql-icon {
  color: var(--ink-muted);
}

.quick-lookup input {
  width: 150px;
  border: none;
  background: transparent;
  font-size: var(--text-sm);
  color: var(--ink-primary);
  outline: none;
}

/* Popovers (Typography & Guide) */
.popover-anchor {
  position: relative;
}

.reader-popover {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  background: var(--bg-elevated);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-md);
  z-index: 80;
  animation: fade-slide-up 0.16s var(--ease-out);
}

.typo-popover {
  width: 268px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pop-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.pop-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.pop-label {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  color: var(--ink-muted);
  letter-spacing: var(--tracking-wide);
}

.pop-val {
  font-size: var(--text-xs);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--ink-secondary);
}

.theme-chip-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}

.theme-chip {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px solid var(--border-default);
  background: var(--bg-subtle);
  color: var(--ink-secondary);
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s, color 0.15s;
}

.theme-chip:hover {
  border-color: var(--border-strong);
  color: var(--ink-primary);
}

.theme-chip.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-ink);
  font-weight: var(--weight-semibold);
}

.swatch {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 1px solid;
  opacity: 0.85;
}

.seg-row {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 3px;
  padding: 3px;
  border-radius: 8px;
  background: var(--bg-recessed);
}

.seg-row button {
  border: none;
  background: transparent;
  border-radius: 6px;
  padding: 5px 8px;
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  color: var(--ink-secondary);
  cursor: pointer;
  transition: background 0.15s, color 0.15s, box-shadow 0.15s;
}

.seg-row button.active {
  background: var(--bg-elevated);
  color: var(--ink-primary);
  font-weight: var(--weight-semibold);
  box-shadow: var(--shadow-xs);
}

.seg-row button.font-opt-editorial {
  font-family: var(--font-display);
}

.seg-row button.font-opt-sans {
  font-family: var(--font-ui);
}

.size-stepper {
  display: flex;
  align-items: center;
  gap: 10px;
}

.size-stepper button {
  width: 30px;
  height: 28px;
  border-radius: 7px;
  border: 1px solid var(--border-default);
  background: var(--bg-subtle);
  color: var(--ink-primary);
  font-size: var(--text-xs);
  font-weight: var(--weight-semibold);
  cursor: pointer;
}

.size-stepper button:hover:not(:disabled) {
  background: var(--bg-hover);
}

.size-stepper button:disabled {
  opacity: 0.4;
  cursor: default;
}

.size-stepper input[type='range'] {
  flex: 1;
  accent-color: var(--accent);
  cursor: pointer;
}

.guide-popover {
  width: 320px;
  padding: 16px 18px;
}

.guide-title {
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-snug);
  color: var(--ink-primary);
  margin-bottom: 10px;
}

.guide-list {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--ink-secondary);
}

.guide-list b {
  color: var(--ink-primary);
  font-weight: var(--weight-semibold);
}
</style>
