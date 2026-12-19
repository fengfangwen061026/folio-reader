/**
 * 原位译文排版引擎（纯函数，无 DOM 依赖，可单测）
 *
 * 问题：中文译文要放回英文原段落的位置，但长度、行数都不同。
 * 策略（由轻到重逐级尝试，直到放得下）：
 *   1. 原字号 + 标准行距
 *   2. 压缩行距
 *   3. 缩小字号（同时行距随之收紧）
 *   4. 向下扩展：占用段落下方的空白（遇到下一个段落/图为止）
 *   5. 向右扩展：占用右侧空白（单栏页面，遇到邻栏/页边距为止）
 *   6. 兜底：最小字号，仍放不下则允许溢出（由调用方决定是否加滚动/截断）
 */

export interface Rect {
  x: number
  y: number // 顶部（屏幕坐标，y 向下）
  w: number
  h: number
}

export interface TypesetInput {
  text: string
  /** 原段落框（屏幕坐标，已按页面缩放） */
  box: Rect
  /** 原文字号（同一坐标单位） */
  fontSize: number
  /** 页面内其它段落框，用于计算可扩展空间 */
  obstacles: Rect[]
  pageW: number
  pageH: number
  /** 标题类：不缩到太小 */
  isTitle?: boolean
  /** 原段落的行数；有值时按原行距计算，避免译文出现松散的大行距 */
  sourceLines?: number
  /** 粗体提示，用于更准确地估算字宽 */
  bold?: boolean
  /** 可选：真实字体宽度测量回调（如 Canvas 2D measureText），消除估算误差导致的意外折行 */
  measureWidth?: (text: string, fontSize: number) => number
  /** 单行文本框优先向右扩展（避免单行短语被拆成两行重叠或畸形换行） */
  preferRightExpand?: boolean
  /** 同栏/同组优先右边界（屏幕 x），单行右扩时优先停留在此边界内 */
  preferredMaxRight?: number
}

export interface TypesetResult {
  fontSize: number
  lineHeight: number
  box: Rect
  lines: number
  overflow: boolean
  /** 实际采用的策略，便于调试与测试 */
  strategy: 'fit' | 'tight' | 'shrink' | 'expand-down' | 'expand-right' | 'min'
}

/** 返回一组字号的中位数，避免少数标题/异常框影响整页基准。 */
export function medianFontSize(values: number[], fallback: number): number {
  const valid = values.filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b)
  if (valid.length === 0) return fallback
  return valid[Math.floor(valid.length / 2)]
}

/**
 * 把 PDF 文本框字号压到稳定的视觉范围。
 * 课件常把不同字体、图片文字和文本层混在一起，原始字号不能直接作为正文译文
 * 字号，否则同一页会出现明显的忽大忽小。图表内标签是另一套字号层级，不能被
 * 正文基准抬大；它们只保留相对页面正文的合理上限。
 */
export function normalizeFontSize(
  source: number,
  pageBase: number,
  isTitle = false,
  isFigureText = false
): number {
  const base = Number.isFinite(pageBase) && pageBase > 0 ? pageBase : 10
  const value = Number.isFinite(source) && source > 0 ? source : base
  // Diagram labels and OCR fragments often use deliberately small type (axis
  // labels, chromosome markers, footnotes). Keeping their source size avoids
  // turning a 7–10pt label into a full-size paragraph after translation.
  if (isFigureText) return Math.min(base * 1.2, value)
  // Titles keep their source hierarchy even on diagram-heavy pages where the
  // body median can be much smaller than the slide heading. The wider range
  // prevents a 24–30pt heading from being capped at 18–21pt just because a
  // page also contains tiny explanatory labels. Body lower bound 0.78 keeps
  // secondary sub-bullets visually subordinate instead of inflating them up.
  const minRatio = isTitle ? 1.15 : 0.78
  const maxRatio = isTitle ? 2.5 : 1.2
  return Math.min(base * maxRatio, Math.max(base * minRatio, value))
}

/* ---------- 文本宽度估算 ---------- */
/** CJK 与全角标点按 1em，半角拉丁/数字按约 0.52~0.58em，空格 0.28em */
export function charWidth(ch: string, fontSize: number): number {
  const c = ch.codePointAt(0) ?? 0
  if (
    (c >= 0x4e00 && c <= 0x9fff) ||
    (c >= 0x3400 && c <= 0x4dbf) ||
    (c >= 0x3000 && c <= 0x303f) ||
    (c >= 0xff00 && c <= 0xffef) ||
    (c >= 0x2018 && c <= 0x201f) ||
    c === 0x2014 ||
    c === 0x2026
  ) {
    return fontSize
  }
  if (ch === ' ') return fontSize * 0.28
  if (/[•●▪◦]/.test(ch)) return fontSize * 0.68
  if (/[ilI.,;:'|!]/.test(ch)) return fontSize * 0.3
  if (/[mwMW]/.test(ch)) return fontSize * 0.8
  if (/[0-9]/.test(ch)) return fontSize * 0.58
  if (/[A-Z]/.test(ch)) return fontSize * 0.64
  return fontSize * 0.52
}

/** 不能出现在行首的标点（避头） */
const NO_LINE_START = new Set('，。、；：？！）】》」』”’…—%,.;:?!)]}')
/** 不能出现在行尾的标点（避尾） */
const NO_LINE_END = new Set('（【《「『“‘([{')

/** 估算字符串单行宽度；有真实测量回调时附带 2% 亚像素缓冲，防止 Chromium 临界折行 */
export function measureSingleLineWidth(
  text: string,
  fontSize: number,
  measureWidth?: (text: string, fontSize: number) => number,
  bold = false
): number {
  if (!text) return 0
  if (text.includes('\n')) {
    return Math.max(...text.split('\n').map((line) => measureSingleLineWidth(line, fontSize, measureWidth, bold)))
  }
  if (measureWidth) return measureWidth(text, fontSize) * 1.02
  const weightScale = bold ? 1.04 : 1
  return [...text].reduce((s, ch) => s + charWidth(ch, fontSize), 0) * weightScale
}

/** 贴近 Chromium 真实折行规则的行数计算：不假设行尾闭标点可悬挂在容器外。 */
export function countLines(
  text: string,
  width: number,
  fontSize: number,
  measureWidth?: (text: string, fontSize: number) => number,
  bold = false
): number {
  if (!text) return 1
  const paragraphs = text.split('\n')
  if (paragraphs.length > 1) {
    return paragraphs.reduce((sum, p) => sum + countLines(p, width, fontSize, measureWidth, bold), 0)
  }
  if (width <= Math.max(2, fontSize * 0.9)) return Math.max(1, [...text].length)
  const tokWidth = (tok: string): number => {
    if (measureWidth) return measureWidth(tok, fontSize) * 1.02
    const weightScale = bold ? 1.04 : 1
    return [...tok].reduce((s, ch) => s + charWidth(ch, fontSize), 0) * weightScale
  }
  // 整行实测可直接放下时直接返回 1，避免逐 token 累加忽略字距调节造成偏宽
  if (measureSingleLineWidth(text, fontSize, measureWidth, bold) <= width) return 1

  let lines = 1
  let cur = 0
  const tokens = text.match(/[A-Za-z0-9][A-Za-z0-9'’\-_.%/+]*|\s+|[\s\S]/gu) ?? []
  let prevTok = ''
  let prevW = 0
  for (const tok of tokens) {
    if (/^\s+$/.test(tok)) {
      if (cur > 0) {
        const sw = tokWidth(' ')
        cur += sw
        prevTok = tok
        prevW = sw
      }
      continue
    }
    const w = tokWidth(tok)
    if (cur + w > width && cur > 0) {
      lines++
      if (NO_LINE_START.has(tok) && prevTok && !/^\s+$/.test(prevTok) && prevW < width * 0.5) {
        // Chromium 避头：将上一字与闭标点一起推入下一行
        cur = prevW + w
      } else if (NO_LINE_END.has(prevTok)) {
        cur = prevW + w
      } else {
        cur = w
      }
      while (cur > width) {
        lines++
        cur -= width
      }
    } else {
      cur += w
      while (cur > width) {
        lines++
        cur -= width
      }
    }
    prevTok = tok
    prevW = w
  }
  return lines
}

/* ---------- 可扩展空间 ---------- */
const overlapsX = (a: Rect, b: Rect): boolean => a.x < b.x + b.w - 0.5 && a.x + a.w > b.x + 0.5
const overlapsY = (a: Rect, b: Rect): boolean => a.y < b.y + b.h - 0.5 && a.y + a.h > b.y + 0.5
const sameRect = (a: Rect, b: Rect): boolean =>
  Math.abs(a.x - b.x) < 0.5 &&
  Math.abs(a.y - b.y) < 0.5 &&
  Math.abs(a.w - b.w) < 0.5 &&
  Math.abs(a.h - b.h) < 0.5

/** 向下最多能扩到哪里（屏幕 y）；同时拦截已与底部轻微重叠的相邻下行 */
export function maxBottom(box: Rect, obstacles: Rect[], pageH: number, self?: Rect): number {
  let limit = pageH * 0.96
  const minY = box.y + Math.max(0.5, Math.min(2, box.h * 0.25))
  for (const o of obstacles) {
    if (o === box || sameRect(o, box) || (self && sameRect(o, self))) continue
    if (o.y >= minY && overlapsX(box, o)) limit = Math.min(limit, o.y - 2)
  }
  return limit
}

/** 向右最多能扩到哪里（屏幕 x） */
export function maxRight(box: Rect, obstacles: Rect[], pageW: number, self?: Rect): number {
  let limit = pageW * 0.95
  const minX = box.x + Math.max(0.5, Math.min(2, box.w * 0.25))
  for (const o of obstacles) {
    if (o === box || sameRect(o, box) || (self && sameRect(o, self))) continue
    const toRight = o.x >= box.x + box.w - 1 || (o.x >= minX && o.x + o.w > box.x + box.w + 0.5)
    if (toRight && overlapsY(box, o)) limit = Math.min(limit, o.x - 4)
  }
  return limit
}

/* ---------- 主算法 ---------- */
export function typeset(input: TypesetInput): TypesetResult {
  const {
    text,
    fontSize,
    obstacles,
    pageW,
    pageH,
    isTitle,
    sourceLines,
    bold = false,
    measureWidth,
    preferRightExpand = false,
    preferredMaxRight
  } = input
  let box = { ...input.box }
  const baseSize = fontSize > 0 && fontSize < 6 ? Math.max(3, fontSize) : Math.max(6, fontSize)
  const minFloor = baseSize < 6 ? Math.max(3, baseSize * 0.72) : 5
  const minSize = Math.max(minFloor, baseSize * (isTitle ? 0.75 : 0.55))
  const calcLines = (w: number, size: number): number => countLines(text, w, size, measureWidth, bold)

  // OCR/text-layer boxes carry the source line count, so use the measured
  // leading first; the old fixed 1.5 multiplier made one-line slide labels
  // visibly drift below their original coordinates.
  const measuredLead = sourceLines && sourceLines > 0
    ? box.h / (sourceLines * baseSize)
    : 1.35
  const maxStdLead = sourceLines === 1 ? 1.3 : 1.5
  const stdLead = Math.max(1.02, Math.min(maxStdLead, measuredLead))
  const minLead = Math.max(0.98, Math.min(1.12, stdLead - 0.08))

  const fits = (size: number, lead: number, b: Rect): { ok: boolean; lines: number } => {
    const lines = calcLines(b.w, size)
    return { ok: lines * size * lead <= b.h + 0.5, lines }
  }
  const done = (
    size: number,
    lead: number,
    b: Rect,
    strategy: TypesetResult['strategy'],
    overflow = false
  ): TypesetResult => ({
    fontSize: size,
    lineHeight: lead,
    box: b,
    lines: calcLines(b.w, size),
    overflow,
    strategy
  })

  // 1) 原字号 + 标准行距
  if (fits(baseSize, stdLead, box).ok) return done(baseSize, stdLead, box, 'fit')

  // 2) 压缩行距
  for (let lead = stdLead - 0.05; lead >= minLead - 1e-6; lead -= 0.05) {
    if (fits(baseSize, lead, box).ok) return done(baseSize, lead, box, 'tight')
  }

  const softMin = Math.max(minSize, baseSize * 0.75)

  // 单行文本框优先向右借用同行空闲空间（先用同栏右边界，再视情况微缩或借用更右侧空白），
  // 避免诸如 "DNA (helix)" → "DNA（螺\n旋）" 之类的无谓折行与字号突变。
  if (preferRightExpand) {
    const availRight = maxRight(box, obstacles, pageW, input.box)
    const colRight = preferredMaxRight !== undefined
      ? Math.min(availRight, Math.max(box.x + box.w, preferredMaxRight))
      : availRight

    const trySingleLineRight = (
      rightLimit: number,
      minTrySize: number,
      requireExpand = false
    ): TypesetResult | null => {
      const maxW = rightLimit - box.x
      if (requireExpand && maxW <= box.w + 1) return null
      if (maxW < box.w - 0.5) return null
      for (let size = baseSize; size >= minTrySize - 1e-6; size -= 0.25) {
        const neededW = Math.ceil(measureSingleLineWidth(text, size, measureWidth, bold)) + 2
        if (neededW > maxW) continue
        const targetW = Math.min(maxW, Math.max(box.w, neededW))
        const candidate: Rect = { ...box, w: targetW }
        for (let lead = stdLead; lead >= minLead - 1e-6; lead -= 0.05) {
          const check = fits(size, lead, candidate)
          if (check.ok && check.lines === 1) {
            return done(size, lead, candidate, targetW > box.w + 0.5 ? 'expand-right' : 'shrink')
          }
        }
      }
      return null
    }

    // 2a) 先在同栏右边界内原字号单行放下
    const inColFull = trySingleLineRight(colRight, baseSize, true)
    if (inColFull) return inColFull

    // 2b) 同栏内轻度微缩（≥ 0.86x）保持单行，不轻易越过栏/卡片右边界
    const inColMild = trySingleLineRight(colRight, Math.max(softMin, baseSize * 0.86))
    if (inColMild) return inColMild

    // 2c) 若栏外右侧无障碍，再适度借用右侧空白保持单行
    if (availRight > colRight + 1) {
      const openRight = trySingleLineRight(availRight, Math.max(softMin, baseSize * 0.82), true)
      if (openRight) return openRight
    }

    // 单行右扩失败后沿用共享的步骤 3–6，先保留同栏右边界
    box = { ...box, w: Math.max(box.w, colRight - box.x) }
  }

  // 3) 缩小字号（≥ 0.75 倍内先尝试，保证可读）
  for (let size = baseSize - 0.25; size >= softMin - 1e-6; size -= 0.25) {
    if (fits(size, minLead, box).ok) return done(size, minLead, box, 'shrink')
  }

  // 4) 向下扩展，再在扩展后的框里重新尝试（允许继续缩到 softMin）
  const bottom = maxBottom(box, obstacles, pageH, input.box)
  if (bottom > box.y + box.h + 1) {
    const grown = { ...box, h: bottom - box.y }
    for (let size = baseSize; size >= softMin - 1e-6; size -= 0.25) {
      for (let lead = stdLead; lead >= minLead - 1e-6; lead -= 0.05) {
        const check = fits(size, lead, grown)
        if (check.ok) {
          const tightH = Math.max(box.h, Math.min(grown.h, Math.ceil(check.lines * size * lead) + 1))
          return done(size, lead, { ...grown, h: tightH }, 'expand-down')
        }
      }
    }
    box = grown
  }

  // 5) 向右扩展（宽度变大，行数减少）；字号从原值开始重新尝试
  // 每次 box 变化后重新计算右边界，避免沿用扩展前的可用宽度
  const right = maxRight(box, obstacles, pageW, input.box)
  if (right > box.x + box.w + 1) {
    const wide = { ...box, w: right - box.x }
    for (let size = baseSize; size >= minSize - 1e-6; size -= 0.25) {
      for (let lead = stdLead; lead >= minLead - 1e-6; lead -= 0.05) {
        if (fits(size, lead, wide).ok) return done(size, lead, wide, 'expand-right')
      }
    }
    box = wide
  }

  // 6) 在最终框内继续从 softMin 缩到 minSize，再标记最小字号溢出
  for (let size = softMin; size >= minSize - 1e-6; size -= 0.25) {
    if (fits(size, minLead, box).ok) return done(size, minLead, box, 'shrink')
  }

  const last = fits(minSize, minLead, box)
  return done(minSize, minLead, box, 'min', !last.ok)
}
