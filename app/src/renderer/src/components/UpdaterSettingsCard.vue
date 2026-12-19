<script setup lang="ts">
import { computed, onMounted } from 'vue'
import {
  checkAppUpdate,
  downloadAppUpdate,
  initUpdater,
  openUpdateReleasePage,
  updaterState
} from '@renderer/stores/updater'
import { toast } from '@renderer/utils/toast'
import AppIcon from '@renderer/components/AppIcon.vue'

onMounted(() => {
  void initUpdater()
})

const isUpdaterBusy = computed(
  () => updaterState.status === 'checking' || updaterState.status === 'downloading'
)

const checkedAtText = computed(() => {
  if (!updaterState.checkedAt) return '尚未检查'
  return new Date(updaterState.checkedAt).toLocaleString('zh-CN', { hour12: false })
})

const versionPillText = computed(() => {
  const base = `v${updaterState.build.version}`
  return updaterState.build.commitSha ? `${base} · ${updaterState.build.shortSha}` : base
})

const canOpenRelease = computed(() =>
  Boolean(updaterState.release?.htmlUrl || updaterState.build.githubRepo)
)

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

async function handleCheckUpdate(): Promise<void> {
  const res = await checkAppUpdate()
  if (res.status === 'available') {
    toast(`发现新版本 ${res.release?.tagName ?? ''}`)
  } else if (res.status === 'up-to-date') {
    toast(res.message || '当前已是最新版本')
  } else if (res.status === 'failed' && res.message) {
    toast(res.message)
  }
}

async function handleDownloadUpdate(): Promise<void> {
  if (updaterState.status === 'available' && updaterState.release?.asset) {
    toast(`开始下载 ${updaterState.release.asset.name}…`)
  }
  const res = await downloadAppUpdate()
  if (res.message) {
    toast(res.message)
  }
}

async function handleOpenRelease(): Promise<void> {
  const opened = await openUpdateReleasePage()
  if (!opened) {
    toast('未配置 GitHub 仓库地址')
  }
}
</script>

<template>
  <section class="pref-card">
    <div class="pref-card-head">
      <div class="pref-head-title">
        <AppIcon name="download" :size="15" class="pref-icon" />
        <span>客户端更新（GitHub Releases）</span>
      </div>
      <span class="ver-pill">{{ versionPillText }}</span>
    </div>

    <div class="pref-card-body">
      <p class="desc">
        自动检查 GitHub Releases 最新正式版本并匹配当前平台安装包；发现新版后可直接下载至下载目录，或前往发布页查看更新说明。
      </p>

      <div class="meta-grid">
        <div class="meta-row">
          <span class="meta-key">当前版本</span>
          <span class="meta-val mono">
            v{{ updaterState.build.version }}（{{ updaterState.build.platform || '—' }} / {{ updaterState.build.arch || '—' }}）
          </span>
        </div>
        <div class="meta-row">
          <span class="meta-key">更新源</span>
          <span class="meta-val mono">
            {{ updaterState.build.githubRepo ? `github.com/${updaterState.build.githubRepo}` : '未配置（发布构建自动注入）' }}
          </span>
        </div>
        <div class="meta-row">
          <span class="meta-key">上次检查</span>
          <span class="meta-val">{{ checkedAtText }}</span>
        </div>
      </div>

      <div v-if="updaterState.status === 'available' && updaterState.release" class="result ok">
        发现新版本：<b>{{ updaterState.release.tagName }}</b>
        <template v-if="updaterState.release.asset">
          · {{ updaterState.release.asset.name }}
          <template v-if="updaterState.release.asset.size">
            （{{ formatBytes(updaterState.release.asset.size) }}）
          </template>
        </template>
        <template v-else>· 当前平台暂无直链安装包，请打开发布页手动下载</template>
      </div>
      <div v-else-if="updaterState.status === 'downloading'" class="result info">
        正在下载安装包：{{ updaterState.stage || '处理中…' }}
      </div>
      <div v-else-if="updaterState.status === 'downloaded' && updaterState.message" class="result ok">
        ✓ {{ updaterState.message }}
      </div>
      <div v-else-if="updaterState.status === 'up-to-date' && updaterState.message" class="result ok">
        ✓ {{ updaterState.message }}
      </div>
      <div v-else-if="updaterState.status === 'failed' && updaterState.message" class="result">
        ✗ {{ updaterState.message }}
      </div>

      <div class="actions">
        <button class="btn" :disabled="isUpdaterBusy" @click="handleCheckUpdate">
          <AppIcon name="refresh" :size="13" :class="{ spinning: updaterState.status === 'checking' }" />
          <span>{{ updaterState.status === 'checking' ? '检查中…' : '检查更新' }}</span>
        </button>
        <button class="btn btn-primary" :disabled="isUpdaterBusy" @click="handleDownloadUpdate">
          <AppIcon
            :name="updaterState.status === 'downloaded' ? 'folder-open' : 'download'"
            :size="13"
          />
          <span>
            {{
              updaterState.status === 'downloading'
                ? updaterState.stage || '下载中…'
                : updaterState.status === 'downloaded'
                  ? '定位已下载安装包'
                  : updaterState.status === 'available'
                    ? updaterState.release?.asset
                      ? '下载新版本安装包'
                      : '前往发布页下载'
                    : '检查并下载'
            }}
          </span>
        </button>
        <button v-if="canOpenRelease" class="btn" @click="handleOpenRelease">
          <AppIcon name="arrow-right" :size="13" />
          <span>打开发布页</span>
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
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

.ver-pill {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  font-weight: var(--weight-medium);
  color: var(--ink-muted);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  padding: 2px 9px;
  border-radius: 999px;
}

.pref-card-body {
  padding: 20px 22px 22px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.desc {
  font-size: var(--text-sm);
  color: var(--ink-muted);
  line-height: var(--leading-relaxed);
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

.actions {
  display: flex;
  gap: 10px;
  margin-top: 2px;
}

.spinning {
  animation: spin 0.8s linear infinite;
}
</style>
