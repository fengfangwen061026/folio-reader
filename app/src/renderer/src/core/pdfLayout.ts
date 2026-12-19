/**
 * PDF 原位译文页面级排版规划器（纯函数，无 DOM 依赖，可单测）
 *
 * 解决单框独立排版导致的四大问题：
 *   1. 相邻行遮罩/文字纵向重叠与裁切（分离遮罩层与文字层 + 按真实行距分配非重叠槽位 + 最终防重叠扫描）
 *   2. 中英文字体视觉大小失衡（CJK 视觉字号缩放 + OCR 高度异常校正 + 保留二级列表层级）
 *   3. 同栏/同段兄弟行忽大忽小与短尾行畸形折行（同栏右边界共享 + 兄弟行字号均衡）
 *   4. 未翻译的缩写/数字/已有中文徽标被白底粗暴覆盖（原文与译文等价时跳过覆盖，保留原图清晰度）
 */

import type { ParaPair } from '@shared/types'
import {
  charWidth,
  countLines,
  maxRight,
  measureSingleLineWidth,
  medianFontSize,
  normalizeFontSize,
  typeset,
  type Rect,
  type TypesetResult
} from './typeset'

export interface PageLayoutInput {
  pairs: ParaPair[]
  pageWidth: number
  pageHeight: number
  scale: number
  /** 可选：真实字体宽度测量函数（渲染端传 Canvas 2D measureText） */
  measureWidth?: (text: string, fontSize: number, bold: boolean) => number
}

export interface PlannedOverlay {
  id: string
  text: string
  /** 背景遮罩矩形（仅覆盖原英文，渲染在下层，绝不遮挡相邻行译文） */
  maskBox: Rect
  /** 译文文本矩形（透明底，渲染在所有遮罩上方） */
  textBox: Rect
  fontSize: number
  lineHeight: number
  fontWeight: '400' | '600'
  lines: number
  overflow: boolean
  /** 极端密集场景下仍放不下且紧邻下行时才裁切，防止字符直接糊在下一行上 */
  clipped: boolean
}

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/
/** CJK 方形字模视觉高度约 0.88em，相对西文 x-height(~0.5em) 需做光学缩放，行间才均衡透气 */
const CJK_OPTICAL_BODY = 0.82
const CJK_OPTICAL_TITLE = 0.84
const LATIN_OPTICAL = 0.96

const overlapsX = (a: Rect, b: Rect): boolean => a.x < b.x + b.w - 0.5 && a.x + a.w > b.x + 0.5

function normalizeCompare(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\s\u00a0]+/g, '')
    .replace(/[•●▪◦·.,;:!?()[\]{}'"`~—–\-_/\\]/g, '')
    .toLowerCase()
}

/** 原文与译文实质相同（如 CDS / guanine / RCSI / 已有中文徽标）时跳过覆盖，直接透出原 PDF 清晰画面 */
export function isUnchangedTranslation(en: string, zh: string): boolean {
  const normZh = normalizeCompare(zh)
  if (!normZh) return true
  return normalizeCompare(en) === normZh
}

/** 估算字符串在 1em 字号下的宽度（用于校验 OCR 异常高框） */
export function estimateTextEmWidth(text: string): number {
  let sum = 0
  for (const ch of text) sum += charWidth(ch, 1)
  return sum
}

/**
 * 估算文本框的真实原文字号（PDF pt）：
 * - 文本层直接采用 pdfjs fontSize
 * - Vision OCR 的 height 是包含上下留白的整框高度（约 1.25× 字号），且偶发把上下两行合并成一个高框
 *   （如化学结构图中的 "cytosine" + "H"），通过「框宽 / 字符 em 宽」识别并回正异常大字号。
 */
export function estimateSourceFontSize(pair: ParaPair): number {
  const lineCount = Math.max(1, pair.lineCount ?? 1)
  const raw = Number.isFinite(pair.fontSize) && (pair.fontSize ?? 0) > 0
    ? (pair.fontSize as number)
    : ((pair.bbox?.height ?? 10) / lineCount) * 0.8

  if (pair.origin !== 'ocr') return raw

  const heightBased = raw * 0.8
  const bbox = pair.bbox
  if (lineCount <= 1 && bbox && bbox.width > 0) {
    const emW = estimateTextEmWidth(pair.en.trim())
    if (emW >= 2.2) {
      const widthImplied = bbox.width / (emW * 0.78)
      if (widthImplied < heightBased * 0.72) {
        // Vision 把两行短标签合进同一个高框时，取按两行拆高与按宽度反推的较高可读值
        return Math.max(4, Math.min(heightBased, Math.max(raw / 2.6, widthImplied)))
      }
    }
  }
  return Math.max(4, heightBased)
}

/**
 * 只有短小、没有项目符号/尾部标点且字号明显大于正文基准的文本框才按标题处理。
 * PDF 课件里较大的图内说明也常被解析器标成 title，不能让它们把译文撑成大字。
 */
export function isHeadingPair(pair: ParaPair, pageBase: number, sourceOverride?: number): boolean {
  if (pair.layoutType !== 'title') return false
  const text = pair.en.trim()
  if (/^#?\d+$/.test(text) || /^[•●▪◦→]/.test(text)) return false
  const source = sourceOverride ?? (
    Number.isFinite(pair.fontSize) && (pair.fontSize ?? 0) > 0
      ? (pair.fontSize as number)
      : pageBase
  )
  return text.length <= 80 && !/[,:;]$/.test(text) && source >= pageBase * 1.15
}

interface WorkingItem {
  pair: ParaPair
  raw: Rect
  maskBox: Rect
  sourceEst: number
  heading: boolean
  figureText: boolean
  bold: boolean
  sourceLines: number
  visualTop: number
  slotH: number
  targetFontPx: number
  colRight: number
  groupId: number
  result: TypesetResult
  clipped: boolean
}

function clampRect(r: Rect, pageW: number, pageH: number): Rect {
  const x = Math.max(0, Math.min(pageW, r.x))
  const y = Math.max(0, Math.min(pageH, r.y))
  const x2 = Math.max(x, Math.min(pageW, r.x + r.w))
  const y2 = Math.max(y, Math.min(pageH, r.y + r.h))
  return { x, y, w: x2 - x, h: y2 - y }
}

/** 把同栏、同字号层级、纵向相邻的文本框聚为视觉组，用于共享右边界与均衡字号 */
function assignVisualGroups(items: WorkingItem[]): WorkingItem[][] {
  const sorted = [...items].sort((a, b) => a.raw.y - b.raw.y || a.raw.x - b.raw.x)
  const groups: WorkingItem[][] = []

  for (const item of sorted) {
    let bestGroup: WorkingItem[] | null = null
    let bestGap = Infinity

    for (const group of groups) {
      const last = group[group.length - 1]
      if (last.heading !== item.heading || last.figureText !== item.figureText) continue
      const maxFs = Math.max(last.targetFontPx, item.targetFontPx)
      const minFs = Math.min(last.targetFontPx, item.targetFontPx)
      if (minFs <= 0 || maxFs / minFs > 1.12) continue

      // 同一视觉列：左边界相近（允许列表悬挂缩进），且不横向漂移成多列表格
      const groupMinX = Math.min(...group.map((m) => m.raw.x))
      const leftClose =
        Math.abs(item.raw.x - last.raw.x) <= maxFs * 2.4 &&
        Math.abs(item.raw.x - groupMinX) <= maxFs * 3.0
      const overlapW = Math.min(last.raw.x + last.raw.w, item.raw.x + item.raw.w) - Math.max(last.raw.x, item.raw.x)
      const xAligned = leftClose || (overlapW >= Math.min(last.raw.w, item.raw.w) * 0.55 && Math.abs(item.raw.x - groupMinX) <= maxFs * 3.5)
      if (!xAligned) continue

      const vGap = item.raw.y - (last.raw.y + last.raw.h)
      if (vGap < -maxFs * 0.8 || vGap > maxFs * 3.6) continue

      if (vGap < bestGap) {
        bestGap = vGap
        bestGroup = group
      }
    }

    if (bestGroup) {
      bestGroup.push(item)
    } else {
      groups.push([item])
    }
  }

  groups.forEach((group, idx) => {
    const colRight = Math.max(...group.map((m) => m.raw.x + m.raw.w))
    for (const member of group) {
      member.groupId = idx
      member.colRight = colRight
    }
  })

  return groups
}

export function layoutPageOverlays(input: PageLayoutInput): PlannedOverlay[] {
  const { pairs, pageWidth, pageHeight, scale, measureWidth } = input
  const pageW = pageWidth * scale
  const pageH = pageHeight * scale
  const validPairs = pairs.filter((p) => Boolean(p.bbox))
  if (validPairs.length === 0) return []

  const toRect = (b: { x: number; y: number; width: number; height: number }): Rect => ({
    x: b.x * scale,
    y: (pageHeight - (b.y + b.height)) * scale,
    w: b.width * scale,
    h: b.height * scale
  })

  const sourceEstMap = new Map<string, number>()
  for (const p of validPairs) sourceEstMap.set(p.id, estimateSourceFontSize(p))

  const textLayerPairs = validPairs.filter((p) => p.origin !== 'ocr')
  const hasTextLayer =
    textLayerPairs.length >= 2 ||
    textLayerPairs.some((p) => p.layoutType === 'text' || p.layoutType === 'title')

  // 计算整页正文基准字号：混合课件优先用文本层正文行，避免被几十个图内 OCR 小标签拉偏
  const basePool = hasTextLayer ? textLayerPairs : validPairs
  const proseSizes = basePool
    .filter((p) => p.layoutType === 'text')
    .map((p) => sourceEstMap.get(p.id) ?? 0)
  const textAndCaptionSizes = basePool
    .filter((p) => p.layoutType === 'text' || p.layoutType === 'figure-caption')
    .map((p) => sourceEstMap.get(p.id) ?? 0)
  const nonFigureSizes = basePool
    .filter((p) => p.layoutType !== 'figure-text')
    .map((p) => sourceEstMap.get(p.id) ?? 0)
  const allSizes = basePool.map((p) => sourceEstMap.get(p.id) ?? 0)

  const hintSource = proseSizes.length > 0
    ? proseSizes
    : textAndCaptionSizes.length > 0
      ? textAndCaptionSizes
      : nonFigureSizes.length > 0
        ? nonFigureSizes
        : allSizes
  const baseHint = medianFontSize(hintSource, 10)
  const bodySizes = basePool
    .filter((p) => p.layoutType !== 'figure-text' && !isHeadingPair(p, baseHint, sourceEstMap.get(p.id)))
    .map((p) => sourceEstMap.get(p.id) ?? 0)
  const pageBaseFont = medianFontSize(
    proseSizes.length > 0
      ? proseSizes
      : textAndCaptionSizes.length > 0
        ? textAndCaptionSizes
        : bodySizes.length > 0
          ? bodySizes
          : nonFigureSizes,
    baseHint
  )

  // 建立所有原始框列表（包含未翻译/跳过项，避免译文向右或向下侵入未翻译标签）
  const rawRectMap = new Map<string, Rect>()
  for (const p of validPairs) rawRectMap.set(p.id, toRect(p.bbox!))

  const activeItems: WorkingItem[] = []
  const inactiveRects: Rect[] = []

  for (const p of validPairs) {
    const raw = rawRectMap.get(p.id)!
    const zh = (p.zh ?? '').trim()
    if (!zh || p.zhStatus !== 'done' || isUnchangedTranslation(p.en, zh)) {
      inactiveRects.push(raw)
      continue
    }

    const sourceEst = sourceEstMap.get(p.id) ?? pageBaseFont
    const heading = isHeadingPair(p, pageBaseFont, sourceEst)
    const isOcrDiagram =
      hasTextLayer &&
      p.origin === 'ocr' &&
      !(heading && (p.bbox?.width ?? 0) > pageWidth * 0.25)
    const figureText =
      p.layoutType === 'figure-text' ||
      isOcrDiagram ||
      sourceEst < pageBaseFont * 0.75

    let normalized = normalizeFontSize(sourceEst, pageBaseFont, heading, figureText)
    if (isOcrDiagram) {
      normalized = Math.min(normalized, pageBaseFont * 0.88)
    }

    const hasCjk = CJK_RE.test(zh)
    const opticalScale = hasCjk ? (heading ? CJK_OPTICAL_TITLE : CJK_OPTICAL_BODY) : LATIN_OPTICAL
    const targetFontPx = normalized * opticalScale * scale
    const sourceLines = Math.max(1, p.lineCount ?? 1)
    const bold = Boolean(p.bold || heading)

    // 文本层单行框的顶部是 baseline + 1.0*fs，高于英文大写字母顶部约 0.18*fs；
    // 译文槽位轻微下移以对齐左侧英文视觉中线，同时保留遮罩覆盖原英文全高。
    const topTrim = p.origin !== 'ocr' && sourceLines === 1
      ? Math.min(raw.h * 0.1, sourceEst * scale * 0.12)
      : 0
    const visualTop = raw.y + topTrim

    const padX = p.origin === 'ocr' ? 0.5 : 1.5
    const padY = p.origin === 'ocr' ? 0.5 : Math.max(1, Math.min(2, raw.h * 0.04))
    const maskBox = clampRect(
      { x: raw.x - padX, y: raw.y - padY, w: raw.w + padX * 2, h: raw.h + padY * 2 },
      pageW,
      pageH
    )

    activeItems.push({
      pair: p,
      raw,
      maskBox,
      sourceEst,
      heading,
      figureText,
      bold,
      sourceLines,
      visualTop,
      slotH: Math.max(4, raw.h - topTrim * 0.5),
      targetFontPx,
      colRight: raw.x + raw.w,
      groupId: -1,
      result: {
        fontSize: targetFontPx,
        lineHeight: 1.15,
        box: { ...raw },
        lines: 1,
        overflow: false,
        strategy: 'fit'
      },
      clipped: false
    })
  }

  if (activeItems.length === 0) return []

  // 按视觉阅读顺序（从上到下、从左到右）排序，确保障碍追踪与防重叠一致
  activeItems.sort((a, b) => a.visualTop - b.visualTop || a.raw.x - b.raw.x)

  // 视觉组聚类：计算同栏右边界，并为后续兄弟行字号均衡做准备
  const groups = assignVisualGroups(activeItems)

  // 预计算每个框的非重叠纵向槽位，并根据真实行距（pitch）限制目标字号上限
  for (let i = 0; i < activeItems.length; i++) {
    const cur = activeItems[i]
    let nextTop = Infinity
    const minNextTop = cur.visualTop + Math.max(1, cur.raw.h * 0.25)

    for (let j = 0; j < activeItems.length; j++) {
      if (i === j) continue
      const other = activeItems[j]
      if (other.visualTop >= minNextTop && overlapsX(cur.raw, other.raw)) {
        nextTop = Math.min(nextTop, other.visualTop)
      }
    }
    for (const r of inactiveRects) {
      if (r.y >= minNextTop && overlapsX(cur.raw, r)) {
        nextTop = Math.min(nextTop, r.y)
      }
    }

    if (nextTop < Infinity) {
      const pitch = nextTop - cur.visualTop
      const gap = Math.max(1, Math.min(2.5, pitch * 0.08))
      const maxSlotH = Math.max(3.5, pitch - gap)
      if (cur.sourceLines === 1) {
        cur.slotH = Math.min(cur.slotH, maxSlotH)
        // 单行字号受真实可用槽高约束，确保 1.12 行高下仍有清晰行间留白
        cur.targetFontPx = Math.min(cur.targetFontPx, maxSlotH / 1.12)
      } else {
        cur.slotH = Math.min(cur.slotH, maxSlotH)
      }
    }
  }

  // 构建动态障碍数组：前驱项排版完成后立即更新其占用区域，防止后续项扩展碰撞
  const dynamicObstacles: Rect[] = [
    ...activeItems.map((it) => ({ x: it.raw.x, y: it.visualTop, w: it.raw.w, h: it.slotH })),
    ...inactiveRects
  ]

  const runTypeset = (idx: number, fontSizePx: number): TypesetResult => {
    const item = activeItems[idx]
    const slotBox: Rect = { x: item.raw.x, y: item.visualTop, w: item.raw.w, h: item.slotH }
    const measure = measureWidth
      ? (text: string, fs: number): number => measureWidth(text, fs, item.bold)
      : undefined
    return typeset({
      text: item.pair.zh.trim(),
      box: slotBox,
      fontSize: fontSizePx,
      sourceLines: item.sourceLines,
      obstacles: dynamicObstacles,
      pageW,
      pageH,
      isTitle: item.heading,
      bold: item.bold,
      measureWidth: measure,
      preferRightExpand: item.sourceLines === 1,
      preferredMaxRight: item.colRight
    })
  }

  // Pass 1: 逐框排版并实时更新动态障碍
  for (let i = 0; i < activeItems.length; i++) {
    const res = runTypeset(i, activeItems[i].targetFontPx)
    activeItems[i].result = res
    const contentH = Math.max(res.box.h, res.lines * res.fontSize * res.lineHeight)
    dynamicObstacles[i] = { x: res.box.x, y: res.box.y, w: res.box.w, h: contentH }
  }

  // Pass 2: 同视觉组兄弟行字号均衡（避免相邻项目符号或同段各行忽大忽小）
  const idxByItem = new Map<WorkingItem, number>()
  activeItems.forEach((it, idx) => idxByItem.set(it, idx))

  for (const group of groups) {
    if (group.length < 2) continue
    const nominal = medianFontSize(group.map((m) => m.targetFontPx), group[0].targetFontPx)
    const fittedSizes = group.map((m) => m.result.fontSize)
    const minFitted = Math.min(...fittedSizes)
    const maxFitted = Math.max(...fittedSizes)
    if (maxFitted - minFitted <= 0.35) continue

    // 常规缩小（≥ 0.85× 目标字号）直接全组统一；若存在极端长行压到很小时，将其余兄弟行压到最多 0.88×，
    // 兼顾视觉均衡与整段可读性。
    const harmonized = minFitted >= nominal * 0.85
      ? minFitted
      : Math.min(maxFitted, Math.max(minFitted, nominal * 0.88))

    for (const member of group) {
      if (member.result.fontSize <= harmonized + 0.2) continue
      const idx = idxByItem.get(member)
      if (idx === undefined) continue
      const res = runTypeset(idx, harmonized)
      member.result = res
      const contentH = Math.max(res.box.h, res.lines * res.fontSize * res.lineHeight)
      dynamicObstacles[idx] = { x: res.box.x, y: res.box.y, w: res.box.w, h: contentH }
    }
  }

  // Pass 3: 单行垂直居中微调 + 最终纵向防重叠兜底扫描
  const finalBoxes: Rect[] = activeItems.map((it) => {
    const r = it.result
    const contentH = r.lines * r.fontSize * r.lineHeight
    let y = r.box.y
    if (r.lines === 1 && contentH < it.slotH - 0.5) {
      y = it.visualTop + (it.slotH - contentH) * 0.45
    }
    return { x: r.box.x, y, w: r.box.w, h: Math.ceil(contentH) + 1 }
  })

  for (let i = 0; i < activeItems.length; i++) {
    const cur = activeItems[i]
    const curBox = finalBoxes[i]
    const zh = cur.pair.zh.trim()
    const measure = measureWidth
      ? (text: string, fs: number): number => measureWidth(text, fs, cur.bold)
      : undefined

    // 找到位于当前框下方且横向重叠的最近后续框
    let blockerIdx = -1
    let blockerY = Infinity
    for (let j = i + 1; j < activeItems.length; j++) {
      const nextBox = finalBoxes[j]
      if (nextBox.y >= curBox.y + 0.5 && overlapsX(curBox, nextBox) && nextBox.y < blockerY) {
        blockerY = nextBox.y
        blockerIdx = j
      }
    }
    for (const r of inactiveRects) {
      if (r.y >= curBox.y + 0.5 && overlapsX(curBox, r) && r.y < blockerY) {
        blockerY = r.y
        blockerIdx = -1
      }
    }
    if (blockerY === Infinity) continue

    const curContentH = (): number => cur.result.lines * cur.result.fontSize * cur.result.lineHeight
    let allowedH = blockerY - curBox.y - 1

    if (curContentH() > allowedH + 0.5) {
      // 1) 优先尝试在不越过右侧障碍的前提下继续略微缩小字号/收紧行距，避免重叠
      const availRight = maxRight(curBox, dynamicObstacles, pageW, dynamicObstacles[i])
      const colW = Math.max(curBox.w, Math.min(availRight - curBox.x, Math.max(curBox.w, cur.colRight - curBox.x)))
      const openW = Math.max(colW, availRight - curBox.x)
      const tryWidths = [curBox.w]
      if (colW > curBox.w + 1) tryWidths.push(colW)
      if (openW > colW + 1) tryWidths.push(openW)
      const minFloor = cur.targetFontPx < 6 ? 3 : Math.max(4.5, cur.targetFontPx * 0.52)
      let resolved = false

      for (let size = cur.result.fontSize; size >= minFloor - 1e-6; size -= 0.25) {
        for (const tryW of tryWidths) {
          const lines = countLines(zh, tryW, size, measure, cur.bold)
          for (const lead of [cur.result.lineHeight, 1.1, 1.04, 1.0]) {
            if (lead > cur.result.lineHeight + 0.01) continue
            if (lines * size * lead <= allowedH + 0.2) {
              const tightW = lines === 1
                ? Math.min(tryW, Math.max(curBox.w, Math.ceil(measureSingleLineWidth(zh, size, measure, cur.bold)) + 2))
                : tryW
              cur.result = {
                ...cur.result,
                fontSize: size,
                lineHeight: lead,
                lines,
                overflow: false,
                box: { x: curBox.x, y: curBox.y, w: tightW, h: Math.ceil(lines * size * lead) + 1 }
              }
              curBox.w = tightW
              curBox.h = cur.result.box.h
              dynamicObstacles[i] = { ...curBox }
              resolved = true
              break
            }
          }
          if (resolved) break
        }
        if (resolved) break
      }

      // 2) 若缩到可读下限仍差一点，且紧邻下方框下方有空白，则温和下移下方框（最多 0.45 倍字号）
      if (!resolved && blockerIdx >= 0) {
        const nextItem = activeItems[blockerIdx]
        const nextBox = finalBoxes[blockerIdx]
        const needed = curContentH() - allowedH
        let nextLimit = pageH * 0.96
        for (let k = blockerIdx + 1; k < activeItems.length; k++) {
          if (finalBoxes[k].y >= nextBox.y + 0.5 && overlapsX(nextBox, finalBoxes[k])) {
            nextLimit = Math.min(nextLimit, finalBoxes[k].y - 1)
          }
        }
        const freeBelow = Math.max(0, nextLimit - (nextBox.y + nextBox.h))
        const nudge = Math.min(needed, freeBelow, nextItem.result.fontSize * 0.45)
        if (nudge > 0.5) {
          nextBox.y += nudge
          allowedH = nextBox.y - curBox.y - 1
          if (curContentH() <= allowedH + 0.5) resolved = true
        }
      }

      // 3) 极端兜底：限制高度并裁切，确保字符绝不直接重叠到下一行文字上
      if (!resolved && curContentH() > allowedH + 0.5) {
        curBox.h = Math.max(4, Math.floor(allowedH))
        cur.result = { ...cur.result, overflow: true }
        cur.clipped = true
      }
    }
  }

  return activeItems.map((it, i) => ({
    id: it.pair.id,
    text: it.pair.zh.trim(),
    maskBox: it.maskBox,
    textBox: finalBoxes[i],
    fontSize: it.result.fontSize,
    lineHeight: it.result.lineHeight,
    fontWeight: it.bold ? '600' : '400',
    lines: it.result.lines,
    overflow: it.result.overflow,
    clipped: it.clipped
  }))
}
