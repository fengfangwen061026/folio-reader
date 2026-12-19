<script setup lang="ts">
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { DocData, ParaPair } from '@shared/types'
import { samplePageBackgrounds, type BoxColorSample } from '@renderer/core/canvasBg'
import { layoutPageOverlays, type PlannedOverlay } from '@renderer/core/pdfLayout'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

const props = defineProps<{
  doc: DocData
  /** 原 PDF canvas；zh 在同一页面坐标上叠加译文 */
  mode: 'zh' | 'orig'
  activePairId?: string
}>()

const emit = defineEmits<{
  (e: 'page-visible', page: number): void
  (e: 'pair-select', id: string): void
}>()

const host = ref<HTMLElement | null>(null)
const error = ref('')
const loading = ref(true)
const hostWidth = ref(0)
const hoveredPairId = ref('')
const loadedPages = ref<Array<{ page: number; width: number; height: number }>>([])
let pdf: pdfjs.PDFDocumentProxy | null = null
let observer: IntersectionObserver | null = null
let resizeObs: ResizeObserver | null = null
const canvasRefs = new Map<number, HTMLCanvasElement>()
const textLayerRefs = new Map<number, HTMLElement>()
const canvasTasks = new Map<number, pdfjs.RenderTask>()
const textLayers = new Map<number, pdfjs.TextLayer>()
const pageTextCache = new Map<number, string>()
const rendered = new Map<number, number>() // page → 渲染时使用的 scale

const pageInfos = computed(() => (props.doc.pdfPages?.length ? props.doc.pdfPages : loadedPages.value))
/** 页面缩放：撑满容器宽度（留 32px 边距），上限 2.2 */
const scale = computed(() => {
  const first = pageInfos.value[0]
  if (!first || hostWidth.value <= 0) return 1
  return Math.min(2.2, Math.max(0.5, (hostWidth.value - 32) / first.width))
})

const pairsByPage = computed<Record<number, ParaPair[]>>(() => {
  const map: Record<number, ParaPair[]> = {}
  for (const pair of props.doc.pairs) {
    if (!pair.bbox) continue
    const list = map[pair.bbox.page] ?? (map[pair.bbox.page] = [])
    list.push(pair)
  }
  return map
})

interface Overlay {
  id: string
  text: string
  maskStyle: Record<string, string>
  textStyle: Record<string, string>
  overflow: boolean
  clipped: boolean
}

const OVERLAY_FONT_FALLBACK =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans SC', 'Microsoft YaHei', sans-serif"
let measureCtx: CanvasRenderingContext2D | null = null

function resolveOverlayFontFamily(): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') return OVERLAY_FONT_FALLBACK
  const token = getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim()
  return token || OVERLAY_FONT_FALLBACK
}

function getMeasureWidthFn(): ((text: string, fontSize: number, bold: boolean) => number) | undefined {
  if (!measureCtx && typeof document !== 'undefined') {
    measureCtx = document.createElement('canvas').getContext('2d')
  }
  if (!measureCtx) return undefined
  const ctx = measureCtx
  const fontFamily = resolveOverlayFontFamily()
  return (text: string, fontSize: number, bold: boolean): number => {
    ctx.font = `${bold ? '600' : '400'} ${fontSize}px ${fontFamily}`
    return ctx.measureText(text).width
  }
}

/** 每页按局部画布采样的遮罩背景色与对比度字色（画布渲染完成后异步补齐） */
const pageColors = ref<Record<number, Record<string, BoxColorSample>>>({})

/** 每页的译文几何排版规划（仅依赖页面与译文，不因颜色采样重算） */
const plannedOverlays = computed<Record<number, PlannedOverlay[]>>(() => {
  const out: Record<number, PlannedOverlay[]> = {}
  if (props.mode !== 'zh') return out
  const s = scale.value
  const measureWidth = getMeasureWidthFn()
  for (const info of pageInfos.value) {
    const pairs = pairsByPage.value[info.page] ?? []
    out[info.page] = layoutPageOverlays({
      pairs,
      pageWidth: info.width,
      pageHeight: info.height,
      scale: s,
      measureWidth
    })
  }
  return out
})

/** 合并几何排版与局部画布背景采样，生成双层渲染样式 */
const overlays = computed<Record<number, Overlay[]>>(() => {
  const out: Record<number, Overlay[]> = {}
  for (const info of pageInfos.value) {
    const planned = plannedOverlays.value[info.page] ?? []
    const colors = pageColors.value[info.page] ?? {}
    out[info.page] = planned.map((item) => {
      const sample = colors[item.id]
      const bg = sample?.bg ?? '#ffffff'
      const ink = sample?.ink ?? '#1c1917'
      return {
        id: item.id,
        text: item.text,
        overflow: item.overflow,
        clipped: item.clipped,
        maskStyle: {
          left: `${item.maskBox.x}px`,
          top: `${item.maskBox.y}px`,
          width: `${item.maskBox.w}px`,
          height: `${item.maskBox.h}px`,
          backgroundColor: bg
        },
        textStyle: {
          left: `${item.textBox.x}px`,
          top: `${item.textBox.y}px`,
          width: `${item.textBox.w}px`,
          height: `${item.textBox.h}px`,
          fontSize: `${item.fontSize}px`,
          lineHeight: String(item.lineHeight),
          fontWeight: item.fontWeight,
          color: ink
        }
      }
    })
  }
  return out
})

function samplePageColors(pageNum: number): void {
  if (props.mode !== 'zh' || canvasTasks.has(pageNum)) return
  const canvas = canvasRefs.get(pageNum)
  const list = plannedOverlays.value[pageNum]
  if (!canvas || !list || list.length === 0) return
  if (rendered.get(pageNum) !== scale.value) return
  const dpr = window.devicePixelRatio || 1
  const sampled = samplePageBackgrounds(
    canvas,
    list.map((o) => ({ id: o.id, rect: o.maskBox })),
    dpr
  )
  pageColors.value = { ...pageColors.value, [pageNum]: sampled }
}

function extractPlainText(items: Array<{ str?: string; hasEOL?: boolean }>): string {
  let out = ''
  for (const item of items) {
    if (typeof item.str !== 'string') continue
    if (item.str) {
      if (out && !out.endsWith('\n') && !out.endsWith(' ') && !item.str.startsWith(' ')) {
        out += ' '
      }
      out += item.str
    }
    if (item.hasEOL) out += '\n'
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

function cancelPageTasks(pageNum: number): void {
  const prevCanvasTask = canvasTasks.get(pageNum)
  if (prevCanvasTask) {
    prevCanvasTask.cancel()
    canvasTasks.delete(pageNum)
  }
  const prevTextLayer = textLayers.get(pageNum)
  if (prevTextLayer) {
    prevTextLayer.cancel()
    textLayers.delete(pageNum)
  }
}

async function renderPage(pageNum: number): Promise<void> {
  if (!pdf) return
  const canvas = canvasRefs.get(pageNum)
  const s = scale.value
  if (!canvas || rendered.get(pageNum) === s) return
  rendered.set(pageNum, s)
  cancelPageTasks(pageNum)

  try {
    const page = await pdf.getPage(pageNum)
    if (rendered.get(pageNum) !== s) return

    const dpr = window.devicePixelRatio || 1
    const viewport = page.getViewport({ scale: s * dpr })
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    const ctx = canvas.getContext('2d', props.mode === 'zh' ? { willReadFrequently: true } : undefined)
    if (ctx) {
      const renderTask = page.render({ canvasContext: ctx, viewport })
      canvasTasks.set(pageNum, renderTask)
      try {
        await renderTask.promise
      } finally {
        if (canvasTasks.get(pageNum) === renderTask) canvasTasks.delete(pageNum)
      }
    }

    if (rendered.get(pageNum) !== s) return

    if (props.mode === 'zh') samplePageColors(pageNum)

    const needTextLayer = props.mode === 'orig' && textLayerRefs.has(pageNum)
    if (needTextLayer || !pageTextCache.has(pageNum)) {
      const textContent = await page.getTextContent()
      if (!pageTextCache.has(pageNum)) {
        pageTextCache.set(
          pageNum,
          extractPlainText(textContent.items as Array<{ str?: string; hasEOL?: boolean }>)
        )
      }
      if (needTextLayer && rendered.get(pageNum) === s) {
        const container = textLayerRefs.get(pageNum)
        if (container) {
          container.innerHTML = ''
          const textViewport = page.getViewport({ scale: s })
          const layer = new pdfjs.TextLayer({
            textContentSource: textContent,
            container,
            viewport: textViewport
          })
          textLayers.set(pageNum, layer)
          try {
            await layer.render()
          } finally {
            if (textLayers.get(pageNum) === layer) textLayers.delete(pageNum)
          }
        }
      }
    }
  } catch (err) {
    const name = err instanceof Error ? err.name : ''
    if (name === 'RenderingCancelledException' || name === 'AbortException') return
    console.warn(`[pdf] 第 ${pageNum} 页渲染异常:`, err)
  }
}

function setCanvas(el: unknown, page: number): void {
  if (el instanceof HTMLCanvasElement) canvasRefs.set(page, el)
  else canvasRefs.delete(page)
}

function setTextLayer(el: unknown, page: number): void {
  if (el instanceof HTMLElement) textLayerRefs.set(page, el)
  else textLayerRefs.delete(page)
}

function hasActiveTextSelection(): boolean {
  const sel = window.getSelection()
  return Boolean(sel && !sel.isCollapsed && sel.toString().trim())
}

function selectPair(id: string): void {
  emit('pair-select', id)
}

function onHitClick(id: string): void {
  if (hasActiveTextSelection()) return
  selectPair(id)
}

function hitTestPair(
  info: { page: number; width: number; height: number },
  ev: MouseEvent
): ParaPair | null {
  const pageEl = ev.currentTarget as HTMLElement | null
  if (!pageEl) return null
  const rect = pageEl.getBoundingClientRect()
  const s = scale.value
  if (s <= 0) return null
  const xPdf = (ev.clientX - rect.left) / s
  const yPdf = info.height - (ev.clientY - rect.top) / s
  const candidates = pairsByPage.value[info.page] ?? []
  let best: ParaPair | null = null
  let bestArea = Infinity
  for (const p of candidates) {
    const b = p.bbox
    if (!b) continue
    if (xPdf >= b.x - 2 && xPdf <= b.x + b.width + 2 && yPdf >= b.y - 2 && yPdf <= b.y + b.height + 2) {
      const area = b.width * b.height
      if (area < bestArea) {
        best = p
        bestArea = area
      }
    }
  }
  return best
}

function onOrigPageMove(info: { page: number; width: number; height: number }, ev: MouseEvent): void {
  if (props.mode !== 'orig') return
  hoveredPairId.value = hitTestPair(info, ev)?.id ?? ''
}

function onOrigPageClick(info: { page: number; width: number; height: number }, ev: MouseEvent): void {
  if (props.mode !== 'orig' || hasActiveTextSelection()) return
  const matched = hitTestPair(info, ev)
  if (matched) selectPair(matched.id)
}

function getPageText(pageNum: number): string {
  return pageTextCache.get(pageNum) ?? ''
}

function observePages(): void {
  observer?.disconnect()
  observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue
        const n = Number((e.target as HTMLElement).dataset.page)
        void renderPage(n)
        emit('page-visible', n)
      }
    },
    { root: host.value, rootMargin: '600px 0px' }
  )
  host.value?.querySelectorAll('.pdf-page').forEach((el) => observer!.observe(el))
}

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  pageTextCache.clear()
  pageColors.value = {}
  try {
    const bytes = await window.electronAPI.docPdfData(props.doc.id)
    if (!bytes) {
      error.value = '找不到原 PDF 文件（可能已被移动或删除），请切换到双栏对照模式'
      return
    }
    pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise
    if (!props.doc.pdfPages?.length) {
      const infos: Array<{ page: number; width: number; height: number }> = []
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n)
        infos.push({ page: n, width: page.view[2] - page.view[0], height: page.view[3] - page.view[1] })
      }
      loadedPages.value = infos
    }
    // 先切换出加载占位，再等待页面节点挂载，否则 IntersectionObserver 看不到任何页面。
    loading.value = false
    await nextTick()
    observePages()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

// 缩放变化 → 清除渲染标记与背景采样缓存并重绘可见页
watch(scale, async () => {
  for (const pageNum of [...rendered.keys()]) cancelPageTasks(pageNum)
  rendered.clear()
  pageColors.value = {}
  await nextTick()
  observePages()
})

// 翻译流式补全时，对已渲染的页面补采新增译文框的局部画布背景色
watch(plannedOverlays, (nextMap) => {
  if (props.mode !== 'zh') return
  const s = scale.value
  for (const [pageNum, renderedScale] of rendered.entries()) {
    if (renderedScale !== s) continue
    const list = nextMap[pageNum]
    if (!list || list.length === 0) continue
    const existing = pageColors.value[pageNum]
    if (!existing || list.some((item) => !existing[item.id])) {
      samplePageColors(pageNum)
    }
  }
})

onMounted(() => {
  if (host.value) {
    hostWidth.value = host.value.clientWidth
    resizeObs = new ResizeObserver(() => {
      hostWidth.value = host.value?.clientWidth ?? 0
    })
    resizeObs.observe(host.value)
  }
  void load()
})

onBeforeUnmount(() => {
  observer?.disconnect()
  resizeObs?.disconnect()
  for (const pageNum of [...canvasTasks.keys()]) cancelPageTasks(pageNum)
  for (const pageNum of [...textLayers.keys()]) cancelPageTasks(pageNum)
  void pdf?.destroy()
})

defineExpose({ host, getHost: () => host.value, getPageText })
</script>

<template>
  <div ref="host" class="pdf-inplace">
    <div v-if="loading" class="pdf-tip">正在加载 PDF…</div>
    <div v-else-if="error" class="pdf-tip err">{{ error }}</div>
    <template v-else>
      <div
        v-for="info in pageInfos"
        :key="info.page"
        class="pdf-page"
        :data-page="info.page"
        :data-pdf-mode="mode"
        :style="{
          width: info.width * scale + 'px',
          height: info.height * scale + 'px',
          '--scale-factor': String(scale)
        }"
        @mousemove="onOrigPageMove(info, $event)"
        @mouseleave="hoveredPairId = ''"
        @click="onOrigPageClick(info, $event)"
      >
        <canvas
          :ref="(el) => setCanvas(el, info.page)"
          :style="{ width: info.width * scale + 'px', height: info.height * scale + 'px' }"
        />
        <!-- 两种 PDF 视图都保留同坐标命中层：canvas 负责完整页面，命中层负责联动高亮。 -->
        <div
          v-for="p in pairsByPage[info.page] ?? []"
          :key="p.id"
          class="pair-hit"
          :class="{
            selected: p.id === activePairId,
            hovered: mode === 'orig' && p.id === hoveredPairId,
            passive: mode === 'orig'
          }"
          :style="{
            left: p.bbox!.x * scale + 'px',
            top: (info.height - (p.bbox!.y + p.bbox!.height)) * scale + 'px',
            width: p.bbox!.width * scale + 'px',
            height: p.bbox!.height * scale + 'px'
          }"
          @click.stop="onHitClick(p.id)"
        />
        <!-- 原文视图：原生 PDF.js 透明文本层，支持直接拖选划词 -->
        <div
          v-if="mode === 'orig'"
          :ref="(el) => setTextLayer(el, info.page)"
          class="textLayer"
        />
        <!-- 扫描页 / 图内 OCR 文本透明选择层，确保无文本层 PDF 也可直接划词 -->
        <template v-if="mode === 'orig'">
          <div
            v-for="p in (pairsByPage[info.page] ?? []).filter((item) => item.origin === 'ocr')"
            :key="'ocr-' + p.id"
            class="ocr-select-box"
            :data-pair-id="p.id"
            :style="{
              left: p.bbox!.x * scale + 'px',
              top: (info.height - (p.bbox!.y + p.bbox!.height)) * scale + 'px',
              width: p.bbox!.width * scale + 'px',
              height: p.bbox!.height * scale + 'px',
              fontSize: Math.max(8, (p.fontSize ?? 11) * scale * 0.85) + 'px'
            }"
          >
            {{ p.en }}
          </div>
        </template>
        <template v-if="mode === 'zh'">
          <!-- 背景遮罩层统一置于译文文字下方，避免相邻行底色裁切上一行译文 -->
          <div
            v-for="o in overlays[info.page]"
            :key="'mask-' + o.id"
            class="zh-mask"
            :style="o.maskStyle"
          />
          <div
            v-for="o in overlays[info.page]"
            :key="o.id"
            class="zh-box"
            :data-pair-id="o.id"
            :class="{ overflow: o.overflow, clipped: o.clipped, selected: o.id === activePairId }"
            :style="o.textStyle"
            :title="o.overflow ? '译文较长，已缩到最小字号仍放不下' : ''"
            @click.stop="onHitClick(o.id)"
          >
            {{ o.text }}
          </div>
        </template>
        <div class="page-no">{{ info.page }} / {{ pageInfos.length }}</div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.pdf-inplace {
  height: 100%;
  overflow-y: auto;
  background: var(--bg-pdf-desk);
  padding: 22px 0 60vh;
}

.pdf-tip {
  text-align: center;
  color: var(--ink-muted);
  padding: 48px 20px;
  font-size: var(--text-base);
  line-height: var(--leading-normal);
}

.pdf-tip.err {
  color: var(--danger);
}

.pdf-page {
  position: relative;
  margin: 0 auto 28px;
  background: #ffffff;
  border-radius: 3px;
  box-shadow: 0 8px 26px rgba(18, 16, 13, 0.14), 0 1px 4px rgba(18, 16, 13, 0.08);
}

.pdf-page canvas {
  display: block;
  border-radius: 3px;
}

/* PDF.js 原生透明文本层：对齐 canvas 字形并支持流畅拖选划词 */
.textLayer {
  position: absolute;
  inset: 0;
  z-index: 2;
  overflow: clip;
  line-height: 1;
  text-align: initial;
  transform-origin: 0 0;
  user-select: text;
  -webkit-user-select: text;
}

.textLayer :deep(span),
.textLayer :deep(br) {
  color: transparent;
  position: absolute;
  white-space: pre;
  cursor: text;
  transform-origin: 0% 0%;
}

.textLayer :deep(::selection) {
  background: rgba(43, 76, 126, 0.24);
  color: transparent;
}

.textLayer :deep(br::selection) {
  background: transparent;
}

/* OCR 文本透明选择层（扫描 PDF / 图内标签） */
.ocr-select-box {
  position: absolute;
  z-index: 3;
  color: transparent;
  line-height: 1.15;
  overflow: hidden;
  cursor: text;
  user-select: text;
  -webkit-user-select: text;
}

.ocr-select-box::selection {
  background: rgba(43, 76, 126, 0.24);
  color: transparent;
}

/* 原文遮罩层：位于所有译文文字下方，按局部画布背景色融合，绝不裁切相邻行译文 */
.zh-mask {
  position: absolute;
  z-index: 2;
  pointer-events: none;
  border-radius: 1px;
}

/* 译文文字层：透明底独立渲染在遮罩上方，保证清晰可读、不互相遮挡且支持划词 */
.zh-box {
  position: absolute;
  z-index: 3;
  background: transparent;
  color: #1c1917;
  box-sizing: border-box;
  padding: 0;
  margin: 0;
  overflow: visible;
  text-align: left;
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: break-word;
  cursor: text;
  user-select: text;
  -webkit-user-select: text;
  font-family: var(--font-ui);
}

.zh-box.clipped {
  overflow: hidden;
}

.zh-box.overflow {
  outline: 1px dashed #d97706;
}

.zh-box.selected {
  background: rgba(43, 76, 126, 0.14);
  outline: 2px solid #2b4c7e;
  border-radius: 2px;
  z-index: 4;
}

.pair-hit {
  position: absolute;
  z-index: 1;
  cursor: pointer;
  background: transparent;
  border-radius: 3px;
  transition: background 0.15s, outline 0.15s;
}

.pair-hit.passive {
  pointer-events: none;
}

.pair-hit:hover,
.pair-hit.hovered {
  background: rgba(43, 76, 126, 0.09);
}

.pair-hit.selected {
  background: rgba(43, 76, 126, 0.06);
  outline: 1.5px solid rgba(43, 76, 126, 0.65);
}

.page-no {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  bottom: -22px;
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  line-height: var(--leading-snug);
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  padding: 1px 9px;
  border-radius: 999px;
  box-shadow: var(--shadow-xs);
  user-select: none;
}
</style>
