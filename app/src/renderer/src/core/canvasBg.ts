/**
 * PDF 画布局部背景色采样器（核心算法纯函数，无 DOM 依赖，可单测）
 *
 * 用于替代写死的 `#ffffff` 译文遮罩底色：
 * 在每个原英文框的外沿采样像素，通过量化众数聚类避开文本墨迹与边线干扰，
 * 还原浅蓝/浅灰卡片、深色标题栏等真实底色，并自动匹配高对比度文字颜色。
 */

import type { Rect } from './typeset'

export interface BoxColorSample {
  bg: string
  ink: string
}

const DEFAULT_BG = '#ffffff'
const DARK_INK = '#1c1917'
const LIGHT_INK = '#f8fafc'

function toHex(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

function luminance(r: number, g: number, b: number): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}

function medianNum(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/**
 * 从 RGBA 像素缓冲中采样单个矩形周边的真实背景色。
 * `rect` 与 `imgW/imgH` 处于同一像素坐标系（已乘 dpr）。
 */
export function sampleRegionBackground(
  pixels: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  rect: Rect
): BoxColorSample {
  if (imgW <= 0 || imgH <= 0 || pixels.length < imgW * imgH * 4) {
    return { bg: DEFAULT_BG, ink: DARK_INK }
  }

  const samples: Array<[number, number, number]> = []
  const pushPixel = (px: number, py: number): void => {
    const x = Math.max(0, Math.min(imgW - 1, Math.round(px)))
    const y = Math.max(0, Math.min(imgH - 1, Math.round(py)))
    const off = (y * imgW + x) * 4
    const a = pixels[off + 3]
    if (a < 128) return
    samples.push([pixels[off], pixels[off + 1], pixels[off + 2]])
  }

  const x1 = rect.x
  const y1 = rect.y
  const x2 = rect.x + rect.w
  const y2 = rect.y + rect.h
  const ring = Math.max(1, Math.min(2, Math.round(Math.min(rect.w, rect.h) * 0.05)))

  // 上下边外沿各采 12 点，左右边外沿各采 4 点（共 32 点）
  const hSteps = 12
  for (let i = 0; i < hSteps; i++) {
    const t = i / (hSteps - 1)
    const sx = x1 + (x2 - x1) * t
    if (y1 - ring >= 0) pushPixel(sx, y1 - ring)
    else pushPixel(sx, y1)
    if (y2 + ring < imgH) pushPixel(sx, y2 + ring)
    else pushPixel(sx, y2 - 1)
  }
  const vSteps = 4
  for (let i = 0; i < vSteps; i++) {
    const t = (i + 0.5) / vSteps
    const sy = y1 + (y2 - y1) * t
    if (x1 - ring >= 0) pushPixel(x1 - ring, sy)
    else pushPixel(x1, sy)
    if (x2 + ring < imgW) pushPixel(x2 + ring, sy)
    else pushPixel(x2 - 1, sy)
  }

  if (samples.length === 0) return { bg: DEFAULT_BG, ink: DARK_INK }

  // 按 8 级步长（每通道 >> 3）聚类，找占比最高的纯色背景簇，自动免疫少量相邻文字/线条墨迹
  const buckets = new Map<number, Array<[number, number, number]>>()
  for (const rgb of samples) {
    const key = ((rgb[0] >> 3) << 10) | ((rgb[1] >> 3) << 5) | (rgb[2] >> 3)
    const list = buckets.get(key)
    if (list) list.push(rgb)
    else buckets.set(key, [rgb])
  }

  let bestCluster: Array<[number, number, number]> = []
  for (const cluster of buckets.values()) {
    if (cluster.length > bestCluster.length) bestCluster = cluster
  }

  // 若周边背景过度杂乱（如跨复杂位图/渐变且主色簇不足 38%），安全回退白底黑字保证可读性
  if (bestCluster.length < samples.length * 0.38) {
    return { bg: DEFAULT_BG, ink: DARK_INK }
  }

  const r = medianNum(bestCluster.map((c) => c[0]))
  const g = medianNum(bestCluster.map((c) => c[1]))
  const b = medianNum(bestCluster.map((c) => c[2]))
  const ink = luminance(r, g, b) < 0.48 ? LIGHT_INK : DARK_INK
  return { bg: rgbToHex(r, g, b), ink }
}

/** 一次读取整页 canvas 像素，为该页所有遮罩框采样背景色与对比度字色 */
export function samplePageBackgrounds(
  canvas: HTMLCanvasElement,
  masks: Array<{ id: string; rect: Rect }>,
  dpr: number
): Record<string, BoxColorSample> {
  const out: Record<string, BoxColorSample> = {}
  if (masks.length === 0 || canvas.width <= 0 || canvas.height <= 0) return out
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return out
  let imgData: ImageData
  try {
    imgData = ctx.getImageData(0, 0, canvas.width, canvas.height)
  } catch {
    return out
  }
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1
  for (const item of masks) {
    const scaledRect: Rect = {
      x: item.rect.x * ratio,
      y: item.rect.y * ratio,
      w: item.rect.w * ratio,
      h: item.rect.h * ratio
    }
    out[item.id] = sampleRegionBackground(imgData.data, canvas.width, canvas.height, scaledRect)
  }
  return out
}
