<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { initAssistant, loadAll, store, ui } from '@renderer/stores/app'
import { initUpdater } from '@renderer/stores/updater'
import { cycleTheme, prefs, THEME_META } from '@renderer/stores/preferences'
import { toast, toastState } from '@renderer/utils/toast'
import AppIcon, { type IconName } from '@renderer/components/AppIcon.vue'
import UpdaterHeaderButton from '@renderer/components/UpdaterHeaderButton.vue'
import ShelfView from '@renderer/views/ShelfView.vue'
import ReaderView from '@renderer/views/ReaderView.vue'
import VocabView from '@renderer/views/VocabView.vue'
import SettingsView from '@renderer/views/SettingsView.vue'

onMounted(async () => {
  await Promise.all([
    store.loaded ? Promise.resolve() : loadAll(),
    initUpdater(),
    initAssistant()
  ])
})

const themeIcon = computed<IconName>(() => {
  if (prefs.theme === 'ink') return 'moon'
  if (prefs.theme === 'sepia') return 'sepia'
  return 'sun'
})

const themeMeta = computed(() => THEME_META[prefs.theme])

function onCycleTheme(): void {
  cycleTheme()
  const meta = THEME_META[prefs.theme]
  toast(`已切换至「${meta.name}」主题`)
}

function openReaderTab(): void {
  if (!ui.currentDocId) {
    if (ui.lastDocId) {
      ui.currentDocId = ui.lastDocId
    } else {
      toast('请先从书架选择一篇文档打开')
      return
    }
  }
  ui.activeView = 'reader'
}
</script>

<template>
  <header class="app-header">
    <div class="header-left">
      <div class="app-brand" title="返回书架" @click="ui.activeView = 'shelf'">
        <span class="brand-mark">
          <AppIcon name="logo" :size="15" :stroke-width="1.85" />
        </span>
        <span class="brand-text">
          双语阅读
          <span class="brand-sub">FOLIO</span>
        </span>
      </div>
    </div>

    <nav class="nav-segmented" aria-label="主导航">
      <button class="nav-tab" :class="{ active: ui.activeView === 'shelf' }" @click="ui.activeView = 'shelf'">
        <AppIcon name="shelf" :size="14" />
        <span>书架</span>
      </button>
      <button class="nav-tab" :class="{ active: ui.activeView === 'reader' }" @click="openReaderTab">
        <AppIcon name="book-open" :size="14" />
        <span>阅读器</span>
      </button>
      <button class="nav-tab" :class="{ active: ui.activeView === 'vocab' }" @click="ui.activeView = 'vocab'">
        <AppIcon name="vocab" :size="14" />
        <span>单词本</span>
        <span v-if="store.words.length > 0" class="nav-count">{{ store.words.length }}</span>
      </button>
    </nav>

    <nav class="header-right" aria-label="外观与设置">
      <button
        class="header-icon-btn theme-pill"
        :title="`当前外观：${themeMeta.name}（点击切换 宣纸 / 羊皮 / 墨夜）`"
        @click="onCycleTheme"
      >
        <AppIcon :name="themeIcon" :size="14" />
        <span class="theme-pill-label">{{ themeMeta.name }}</span>
      </button>

      <UpdaterHeaderButton />

      <button
        class="header-icon-btn icon-only"
        :class="{ active: ui.activeView === 'settings' }"
        title="偏好设置"
        aria-label="偏好设置"
        @click="ui.activeView = 'settings'"
      >
        <AppIcon name="settings" :size="15" />
      </button>
    </nav>
  </header>

  <ShelfView v-if="ui.activeView === 'shelf'" />
  <ReaderView v-else-if="ui.activeView === 'reader'" :key="ui.currentDocId ?? 'none'" />
  <VocabView v-else-if="ui.activeView === 'vocab'" />
  <SettingsView v-else-if="ui.activeView === 'settings'" />

  <Teleport to="body">
    <div class="toast" :class="{ show: toastState.show }">{{ toastState.text }}</div>
  </Teleport>
</template>
