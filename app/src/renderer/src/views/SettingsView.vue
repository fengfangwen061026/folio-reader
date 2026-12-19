<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { refreshLlmReady } from '@renderer/stores/app'
import {
  prefs,
  THEME_META,
  type AppTheme,
  type ReaderLeading
} from '@renderer/stores/preferences'
import { toast } from '@renderer/utils/toast'
import AppIcon from '@renderer/components/AppIcon.vue'
import UpdaterSettingsCard from '@renderer/components/UpdaterSettingsCard.vue'

const THEME_LIST: AppTheme[] = ['paper', 'sepia', 'ink']
const LEADING_OPTIONS: { value: ReaderLeading; label: string }[] = [
  { value: 'compact', label: '紧凑' },
  { value: 'normal', label: '舒适' },
  { value: 'relaxed', label: '宽松' }
]

const showApiKey = ref(false)

const form = reactive({
  baseUrl: '',
  model: '',
  key: ''
})

const status = reactive({
  keySet: false,
  encryption: false,
  testing: false,
  result: ''
})

onMounted(async () => {
  const s = await window.electronAPI.getSettings()
  form.baseUrl = s.baseUrl
  form.model = s.model
  status.keySet = s.keySet
  status.encryption = s.encryptionAvailable
})

async function save(): Promise<void> {
  await window.electronAPI.saveSettings({
    baseUrl: form.baseUrl,
    model: form.model,
    key: form.key ? form.key : undefined
  })
  const s = await window.electronAPI.getSettings()
  status.keySet = s.keySet
  form.key = ''
  showApiKey.value = false
  void refreshLlmReady()
  toast('设置已保存')
}

async function test(): Promise<void> {
  status.testing = true
  status.result = ''
  try {
    const reply = await window.electronAPI.testLlm()
    status.result = '✓ 连接正常：' + reply
  } catch (e) {
    status.result = '✗ ' + (e instanceof Error ? e.message : String(e))
  } finally {
    status.testing = false
  }
}
</script>

<template>
  <div class="view settings-view">
    <div class="settings-container">
      <header class="settings-hero">
        <h1 class="hero-title">偏好设置</h1>
        <p class="hero-sub">定制你的阅读纸色、双语排版节奏、AI 模型接口与客户端更新</p>
      </header>

      <!-- 外观与阅读美学 -->
      <section class="pref-card">
        <div class="pref-card-head">
          <div class="pref-head-title">
            <AppIcon name="type" :size="15" class="pref-icon" />
            <span>外观与阅读版式</span>
          </div>
          <span class="head-pill">{{ THEME_META[prefs.theme].name }}</span>
        </div>

        <div class="pref-card-body">
          <div class="theme-grid">
            <button
              v-for="t in THEME_LIST"
              :key="t"
              type="button"
              class="theme-card"
              :class="{ active: prefs.theme === t }"
              @click="prefs.theme = t"
            >
              <div class="theme-preview" :style="{ background: THEME_META[t].shell }">
                <div class="tp-sidebar" :style="{ background: THEME_META[t].sidebar }">
                  <span class="tp-line short" :style="{ background: THEME_META[t].ink }" />
                  <span class="tp-line" :style="{ background: THEME_META[t].accent, opacity: 0.7 }" />
                  <span class="tp-line short" :style="{ background: THEME_META[t].ink }" />
                </div>
                <div class="tp-page" :style="{ background: THEME_META[t].surface }">
                  <span class="tp-accent" :style="{ background: THEME_META[t].accent }" />
                  <span class="tp-line" :style="{ background: THEME_META[t].ink }" />
                  <span class="tp-line med" :style="{ background: THEME_META[t].ink }" />
                  <span class="tp-line short" :style="{ background: THEME_META[t].ink }" />
                </div>
              </div>
              <div class="theme-meta">
                <div class="theme-name-row">
                  <span class="theme-name">{{ THEME_META[t].name }}</span>
                  <span v-if="prefs.theme === t" class="theme-check">
                    <AppIcon name="check" :size="11" />
                  </span>
                </div>
                <span class="theme-sub">{{ THEME_META[t].subtitle }}</span>
              </div>
            </button>
          </div>

          <div class="typo-controls-grid">
            <div class="control-block">
              <span class="control-label">双语正文字体</span>
              <div class="seg-control">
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

            <div class="control-block">
              <span class="control-label">行距呼吸感</span>
              <div class="seg-control">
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
          </div>

          <div class="size-row">
            <span class="control-label">阅读字号</span>
            <input v-model.number="prefs.readerFontSize" type="range" min="14" max="22" step="1" />
            <span class="size-val">{{ prefs.readerFontSize }} px</span>
          </div>

          <div class="live-specimen">
            <p class="specimen-en" lang="en">
              Good typography is invisible until it invites you to linger on a sentence.
            </p>
            <p class="specimen-zh" lang="zh-CN">
              好的排版从不喧宾夺主，它只是安静地邀你在字句之间多驻足片刻。
            </p>
          </div>
        </div>
      </section>

      <!-- LLM 设置 -->
      <section class="pref-card">
        <div class="pref-card-head">
          <div class="pref-head-title">
            <AppIcon name="sparkle" :size="15" class="pref-icon" />
            <span>大语言模型（LLM）</span>
          </div>
          <span class="head-pill" :class="{ ok: status.keySet }">
            {{ status.keySet ? '密钥已配置' : '待配置' }}
          </span>
        </div>

        <div class="pref-card-body">
          <p class="desc">
            翻译、语境查词与知识库导读助手共用同一份 <b>OpenAI 兼容接口</b>配置。
            API Key 仅存储在本机（macOS Keychain 加密，未签名开发构建回落本地存储）。
          </p>

          <div class="field-stack">
            <label class="field">
              <span>Base URL</span>
              <input v-model="form.baseUrl" class="ui-input" placeholder="例如 https://api.example.com/v1" />
            </label>

            <label class="field">
              <span>Model</span>
              <input v-model="form.model" class="ui-input" placeholder="例如 deepseek-chat / gpt-4o-mini / claude-..." />
            </label>

            <label class="field">
              <span>API Key</span>
              <div class="secret-input-wrap">
                <input
                  v-model="form.key"
                  class="ui-input secret-input"
                  :type="showApiKey ? 'text' : 'password'"
                  :placeholder="status.keySet ? '已安全保存（留空则保持不变）' : 'sk-...'"
                />
                <button
                  type="button"
                  class="secret-toggle"
                  :title="showApiKey ? '隐藏密钥' : '显示密钥'"
                  @click="showApiKey = !showApiKey"
                >
                  <AppIcon :name="showApiKey ? 'eye-off' : 'eye'" :size="14" />
                </button>
              </div>
            </label>
          </div>

          <div class="actions">
            <button class="btn btn-primary" @click="save">保存配置</button>
            <button class="btn" :disabled="status.testing" @click="test">
              <AppIcon name="refresh" :size="13" :class="{ spinning: status.testing }" />
              <span>{{ status.testing ? '测试连接中…' : '测试连接' }}</span>
            </button>
          </div>

          <div v-if="status.result" class="result" :class="{ ok: status.result.startsWith('✓') }">
            {{ status.result }}
          </div>

          <div v-if="!status.encryption" class="warn">
            <AppIcon name="alert" :size="14" />
            <span>当前为未签名开发环境，safeStorage 加密不可用，Key 以本地明文保存（正式签名版自动启用 Keychain）。</span>
          </div>
        </div>
      </section>

      <!-- 客户端更新 -->
      <UpdaterSettingsCard />
    </div>
  </div>
</template>

<style scoped>
.settings-view {
  background: var(--bg-subtle);
  justify-content: center;
  overflow-y: auto;
  align-items: flex-start;
  padding: 28px 24px 56px;
}

.settings-container {
  width: 100%;
  max-width: 680px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.settings-hero {
  padding: 4px 4px 2px;
}

.hero-title {
  font-family: var(--font-display);
  font-size: var(--text-3xl);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-tight);
  letter-spacing: var(--tracking-tight);
  color: var(--ink-primary);
}

.hero-sub {
  margin-top: 5px;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--ink-muted);
}

.pref-card {
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-xs);
  overflow: hidden;
}

.pref-card-head {
  padding: 15px 22px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.pref-head-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: var(--text-md);
  font-weight: var(--weight-semibold);
  line-height: var(--leading-snug);
  color: var(--ink-primary);
}

.pref-icon {
  color: var(--accent);
}

.head-pill,
.ver-pill {
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  color: var(--ink-muted);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  padding: 2px 9px;
  border-radius: 999px;
}

.head-pill.ok {
  color: var(--sage);
  background: var(--sage-soft);
  border-color: var(--sage-border);
}

.ver-pill {
  font-family: var(--font-mono);
}

.pref-card-body {
  padding: 20px 22px 22px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* Theme Visual Cards */
.theme-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
}

.theme-card {
  text-align: left;
  border: 1.5px solid var(--border-default);
  background: var(--bg-surface);
  border-radius: var(--radius-md);
  padding: 9px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 10px;
  transition: border-color 0.16s, box-shadow 0.16s, transform 0.14s;
}

.theme-card:hover {
  border-color: var(--border-strong);
  transform: translateY(-1px);
}

.theme-card.active {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-ring);
}

.theme-preview {
  height: 66px;
  border-radius: 7px;
  padding: 6px;
  display: grid;
  grid-template-columns: 32% 1fr;
  gap: 5px;
  border: 1px solid rgba(128, 128, 128, 0.15);
}

.tp-sidebar,
.tp-page {
  border-radius: 4px;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.tp-accent {
  width: 22px;
  height: 4px;
  border-radius: 2px;
  margin-bottom: 2px;
}

.tp-line {
  height: 3px;
  border-radius: 2px;
  opacity: 0.28;
  width: 100%;
}

.tp-line.med {
  width: 78%;
}

.tp-line.short {
  width: 56%;
}

.theme-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 0 2px;
}

.theme-name-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.theme-name {
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  color: var(--ink-primary);
}

.theme-check {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--ink-inverse);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.theme-sub {
  font-size: var(--text-xs);
  line-height: var(--leading-snug);
  color: var(--ink-muted);
}

/* Typography Controls */
.typo-controls-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}

.control-block {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.control-label {
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  color: var(--ink-secondary);
}

.seg-control {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  background: var(--bg-recessed);
}

.seg-control button {
  border: none;
  background: transparent;
  padding: 6px 10px;
  border-radius: 6px;
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  color: var(--ink-secondary);
  cursor: pointer;
  transition: background 0.15s, color 0.15s, box-shadow 0.15s;
}

.seg-control button.active {
  background: var(--bg-elevated);
  color: var(--ink-primary);
  font-weight: var(--weight-semibold);
  box-shadow: var(--shadow-xs);
}

.seg-control button.font-opt-editorial {
  font-family: var(--font-display);
}

.seg-control button.font-opt-sans {
  font-family: var(--font-ui);
}

.size-row {
  display: flex;
  align-items: center;
  gap: 14px;
}

.size-row input[type='range'] {
  flex: 1;
  accent-color: var(--accent);
  cursor: pointer;
}

.size-val {
  min-width: 48px;
  text-align: right;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

/* Live Reading Specimen */
.live-specimen {
  padding: 16px 20px;
  border-radius: var(--radius-md);
  background: var(--bg-reader);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.specimen-en {
  font-family: var(--reader-en-font);
  font-size: var(--reader-en-size);
  line-height: var(--reader-en-leading);
  text-wrap: pretty;
  color: var(--ink-primary);
}

.specimen-zh {
  font-family: var(--reader-zh-font);
  font-size: var(--reader-zh-size);
  line-height: var(--reader-zh-leading);
  letter-spacing: var(--reader-zh-tracking);
  color: var(--ink-secondary);
}

/* Forms & Copy */
.desc {
  font-size: var(--text-sm);
  color: var(--ink-muted);
  line-height: var(--leading-relaxed);
}

.desc b {
  color: var(--ink-primary);
  font-weight: var(--weight-semibold);
}

.desc code {
  font-family: var(--font-mono);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  padding: 1px 6px;
  border-radius: 5px;
  font-size: var(--text-xs);
  color: var(--ink-primary);
}

.field-stack {
  display: flex;
  flex-direction: column;
  gap: 13px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field > span {
  font-size: var(--text-sm);
  font-weight: var(--weight-medium);
  color: var(--ink-secondary);
}

.secret-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.secret-input {
  width: 100%;
  padding-right: 38px;
}

.secret-toggle {
  position: absolute;
  right: 6px;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ink-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.secret-toggle:hover {
  background: var(--bg-hover);
  color: var(--ink-primary);
}

.actions {
  display: flex;
  gap: 10px;
  margin-top: 2px;
}

.meta-grid {
  display: flex;
  flex-direction: column;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.meta-row {
  display: flex;
  align-items: baseline;
  gap: 14px;
  padding: 10px 14px;
  font-size: var(--text-sm);
}

.meta-row + .meta-row {
  border-top: 1px solid var(--border-subtle);
}

.meta-key {
  width: 68px;
  flex-shrink: 0;
  color: var(--ink-muted);
}

.meta-val {
  color: var(--ink-primary);
  word-break: break-all;
}

.meta-val.mono {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}

.result {
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  padding: 10px 13px;
  border-radius: var(--radius-sm);
  background: var(--danger-soft);
  border: 1px solid var(--danger-border);
  color: var(--danger);
  word-break: break-all;
}

.result.ok {
  background: var(--sage-soft);
  border-color: var(--sage-border);
  color: var(--sage);
}

.result.info {
  background: var(--accent-soft);
  border-color: var(--accent-ring);
  color: var(--accent-ink);
}

.warn {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: var(--text-xs);
  color: var(--amber);
  background: var(--amber-soft);
  border: 1px solid var(--amber-border);
  border-radius: var(--radius-sm);
  padding: 9px 12px;
  line-height: var(--leading-normal);
}

.spinning {
  animation: spin 0.8s linear infinite;
}
</style>
