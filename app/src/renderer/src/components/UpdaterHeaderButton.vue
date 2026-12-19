<script setup lang="ts">
import { computed } from 'vue'
import { ui } from '@renderer/stores/app'
import { checkAppUpdate, downloadAppUpdate, updaterState } from '@renderer/stores/updater'
import { toast } from '@renderer/utils/toast'
import AppIcon from '@renderer/components/AppIcon.vue'

const isUpdaterBusy = computed(
  () => updaterState.status === 'checking' || updaterState.status === 'downloading'
)

const updateButtonLabel = computed(() => {
  switch (updaterState.status) {
    case 'available':
      return '发现新版'
    case 'downloading':
      return updaterState.stage || '下载中…'
    case 'downloaded':
      return '定位安装包'
    case 'checking':
      return '检查中…'
    case 'failed':
      return '更新失败'
    default:
      return '更新'
  }
})

const updateButtonTitle = computed(() => {
  const local = `v${updaterState.build.version}`
  switch (updaterState.status) {
    case 'available': {
      const target = updaterState.release?.tagName ?? ''
      const actionHint = updaterState.release?.asset
        ? `点击下载 ${updaterState.release.asset.name}`
        : '点击前往 GitHub Release 下载'
      return `发现新版本 ${target}（当前 ${local}）· ${actionHint}`
    }
    case 'downloading':
      return `正在下载新版本安装包：${updaterState.stage || '处理中…'}`
    case 'downloaded':
      return `${updaterState.message || '安装包已下载完成'} · 点击在文件管理器中定位`
    case 'checking':
      return '正在检查 GitHub Releases 最新版本…'
    case 'failed':
      return `${updaterState.message || '更新检查失败'}\n点击打开设置页查看详情或重试`
    case 'up-to-date':
      return `${updaterState.message || '已是最新版本'}（当前 ${local}）· 点击重新检查`
    default:
      return `当前版本 ${local} · 点击检查 GitHub Releases 更新`
  }
})

async function onUpdateButtonClick(): Promise<void> {
  if (isUpdaterBusy.value) return
  if (updaterState.status === 'available' || updaterState.status === 'downloaded') {
    if (updaterState.status === 'available') {
      toast(
        updaterState.release?.asset
          ? `开始下载 ${updaterState.release.tagName} 安装包…`
          : `正在打开 ${updaterState.release?.tagName ?? '最新'} 发布页…`
      )
    }
    const result = await downloadAppUpdate()
    if (result.message) {
      toast(result.message)
    }
    return
  }
  if (updaterState.status === 'failed') {
    ui.activeView = 'settings'
    return
  }
  const result = await checkAppUpdate()
  if (result.status === 'available') {
    toast(`发现新版本 ${result.release?.tagName ?? ''}，再次点击「发现新版」即可下载`)
  } else if (result.status === 'up-to-date') {
    toast(result.message || '当前已是最新版本')
  } else if (result.status === 'failed' && result.message) {
    toast(result.message)
  }
}
</script>

<template>
  <button
    class="update-btn"
    :class="{
      available: updaterState.status === 'available',
      downloading: updaterState.status === 'downloading',
      downloaded: updaterState.status === 'downloaded',
      failed: updaterState.status === 'failed'
    }"
    :disabled="isUpdaterBusy"
    :title="updateButtonTitle"
    @click="onUpdateButtonClick"
  >
    <span v-if="isUpdaterBusy" class="update-spinner" aria-hidden="true" />
    <AppIcon v-else-if="updaterState.status === 'available'" name="download" :size="13" />
    <AppIcon v-else-if="updaterState.status === 'downloaded'" name="folder-open" :size="13" />
    <AppIcon v-else-if="updaterState.status === 'failed'" name="alert" :size="13" />
    <AppIcon v-else name="refresh" :size="13" />
    <span>{{ updateButtonLabel }}</span>
    <span
      v-if="updaterState.status === 'available' || updaterState.status === 'failed'"
      class="update-dot"
      aria-hidden="true"
    />
  </button>
</template>
