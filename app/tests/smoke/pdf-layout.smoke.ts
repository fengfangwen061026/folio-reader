// 冒烟测试：PDF 页面级译文防重叠排版与画布背景采样
import type { ParaPair } from '../../src/shared/types.ts'
import { sampleRegionBackground } from '../../src/renderer/src/core/canvasBg.ts'
import {
  estimateSourceFontSize,
  isUnchangedTranslation,
  layoutPageOverlays,
  type PlannedOverlay
} from '../../src/renderer/src/core/pdfLayout.ts'

const assert = (cond: boolean, msg: string): void => {
  if (!cond) {
    console.error('FAIL:', msg)
    process.exit(1)
  }
  console.log('PASS:', msg)
}

function pair(
  id: string,
  en: string,
  zh: string,
  bbox: { x: number; y: number; width: number; height: number },
  opts: Partial<ParaPair> = {}
): ParaPair {
  return {
    id,
    en,
    zh,
    zhStatus: 'done',
    bbox: { ...bbox, page: 1 },
    layoutType: 'text',
    fontSize: 18,
    lineCount: 1,
    origin: 'text',
    ...opts
  }
}

function assertNoVerticalOverlap(overlays: PlannedOverlay[], label: string): void {
  for (let i = 0; i < overlays.length; i++) {
    for (let j = i + 1; j < overlays.length; j++) {
      const a = overlays[i].textBox
      const b = overlays[j].textBox
      const ox = a.x < b.x + b.w - 0.5 && a.x + a.w > b.x + 0.5
      const oy = a.y < b.y + b.h - 0.5 && a.y + a.h > b.y + 0.5
      if (ox && oy) {
        console.error(
          `OVERLAP in ${label}: "${overlays[i].text}" (${JSON.stringify(a)}) vs "${overlays[j].text}" (${JSON.stringify(b)})`
        )
        process.exit(1)
      }
    }
  }
  console.log(`PASS: ${label} 全部 ${overlays.length} 个译文框零纵向重叠`)
}

// 1) 未翻译等价项识别
assert(isUnchangedTranslation('CDS', '•CDS'), '•CDS 与 CDS 判定为未变化')
assert(isUnchangedTranslation('guanine', 'guanine'), '相同英文标签判定为未变化')
assert(isUnchangedTranslation('国际创新药学院', '国际创新药学院'), '已有中文徽标判定为未变化')
assert(!isUnchangedTranslation('DNA (helix)', 'DNA（螺旋）'), '含真实译文时保留覆盖')

// 2) 场景一：紧行距 PPT 课件（模拟截屏 1：多行项目符号 + 二级缩进子项）
// 18pt 正文，bbox 高 22.5pt（1.25×），基线间距 20pt（原始 PDF 框互相重叠 2.5pt！）
const slide1Pairs: ParaPair[] = [
  pair('t1', 'WHY IS BACTERIAL GENETICS RELEVANT TO', '细菌遗传学为何与……相关', { x: 40, y: 345, width: 520, height: 35 }, { layoutType: 'title', fontSize: 28, bold: true }),
  pair('t2', 'PHARMACISTS/SCIENTISTS?', '药师/科学家？', { x: 40, y: 313, width: 320, height: 35 }, { layoutType: 'title', fontSize: 28, bold: true }),
  pair('b1a', '• Many diagnostic applications are based on identifying genetics features of', '• 许多诊断应用基于识别……的遗传特征', { x: 40, y: 268, width: 520, height: 22.5 }),
  pair('b1b', 'bacteria', '细菌', { x: 54, y: 248, width: 70, height: 22.5 }),
  pair('b1sub', '• E.g. pathogen identification, antibiotic resistance genes & virulence genes', '• 例如：病原体鉴定、抗生素耐药基因和毒力基因', { x: 64, y: 222, width: 470, height: 18 }, { fontSize: 14.5 }),
  pair('b2', '• Some antibiotics target genetic processes', '• 某些抗生素靶向遗传过程', { x: 40, y: 175, width: 340, height: 22.5 }),
  pair('b3a', '• Pharmacists are concerned with the emergence of antibiotic resistant', '• 药师关注抗生素耐药性的出现', { x: 40, y: 120, width: 490, height: 22.5 }),
  pair('b3b', 'microorganisms', '微生物', { x: 54, y: 100, width: 130, height: 22.5 }),
  pair('b4a', '• Genetic engineering of bacteria for research/bioprocessing/products for', '• 用于研究/生物加工/产品的细菌基因工程', { x: 40, y: 55, width: 510, height: 22.5 }),
  pair('b4b', 'human use', '人类使用', { x: 54, y: 35, width: 95, height: 22.5 })
]
const s1Overlays = layoutPageOverlays({ pairs: slide1Pairs, pageWidth: 720, pageHeight: 405, scale: 1 })
assertNoVerticalOverlap(s1Overlays, '紧行距多行项目符号课件')

const byId1 = new Map(s1Overlays.map((o) => [o.id, o]))
const mainBulletSizes = ['b1a', 'b1b', 'b2', 'b3a', 'b3b', 'b4a', 'b4b'].map((id) => byId1.get(id)!.fontSize)
assert(
  Math.max(...mainBulletSizes) - Math.min(...mainBulletSizes) <= 0.5,
  `同一级项目符号字号均衡一致（min=${Math.min(...mainBulletSizes).toFixed(1)}, max=${Math.max(...mainBulletSizes).toFixed(1)}）`
)
assert(
  byId1.get('b1sub')!.fontSize < byId1.get('b1a')!.fontSize - 1,
  `二级子项保留更小视觉层级（sub=${byId1.get('b1sub')!.fontSize.toFixed(1)} < main=${byId1.get('b1a')!.fontSize.toFixed(1)}）`
)
assert(byId1.get('b1a')!.fontSize < 18 * 0.9, `中文字号经过光学缩放不再臃肿（${byId1.get('b1a')!.fontSize.toFixed(1)}px < 18px）`)

// 3) 场景二：浅蓝卡片内紧行距列表 + 短尾行 DNA (helix) + 未变化图例 •CDS（模拟截屏 2）
const slide2Pairs: ParaPair[] = [
  pair('title', 'Bacterial genome', '细菌基因组', { x: 40, y: 335, width: 220, height: 35 }, { layoutType: 'title', fontSize: 28, bold: true }),
  pair('c1a', '• Genome contains genetic information', '• 基因组包含遗传信息', { x: 42, y: 210, width: 245, height: 22.5 }),
  pair('c1b', 'required for all cellular processes', '所有细胞过程所必需', { x: 54, y: 190, width: 215, height: 22.5 }),
  pair('c2a', '• Circular molecule of double stranded', '• 双链环状分子', { x: 42, y: 145, width: 245, height: 22.5 }),
  pair('c2b', 'DNA (helix)', 'DNA（螺旋）', { x: 54, y: 125, width: 78, height: 22.5 }),
  pair('c3a', '• Contains approx. 4000 genes; 5 million', '• 约含 4000 个基因；500 万个', { x: 42, y: 80, width: 255, height: 22.5 }),
  pair('c3b', 'DNA base pairs', 'DNA 碱基对', { x: 54, y: 60, width: 115, height: 22.5 }),
  pair('cds', 'CDS', '•CDS', { x: 640, y: 95, width: 35, height: 11 }, { layoutType: 'figure-text', fontSize: 9, origin: 'ocr' })
]
const s2Overlays = layoutPageOverlays({ pairs: slide2Pairs, pageWidth: 720, pageHeight: 405, scale: 1 })
assertNoVerticalOverlap(s2Overlays, '蓝卡片列表与短尾行课件')
const byId2 = new Map(s2Overlays.map((o) => [o.id, o]))
assert(byId2.get('c2b')!.lines === 1, `DNA（螺旋）保持单行不畸形拆行（lines=${byId2.get('c2b')!.lines}）`)
assert(
  Math.abs(byId2.get('c2b')!.fontSize - byId2.get('c2a')!.fontSize) <= 0.3,
  `DNA（螺旋）与上行保持同等字号（${byId2.get('c2b')!.fontSize.toFixed(1)} vs ${byId2.get('c2a')!.fontSize.toFixed(1)}）`
)
assert(!byId2.has('cds'), '未翻译图例 •CDS 自动跳过覆盖，保留原图清晰标识')

// 4) 场景三：编号子列表 + 图内 OCR 高框异常（模拟截屏 3：cytosine H 合并异常 + guanine/CIN 未变化）
const slide3Pairs: ParaPair[] = [
  pair('p1', '• The basic building blocks of DNA', '• DNA 的基本组成单位', { x: 42, y: 220, width: 230, height: 22.5 }),
  pair('p2', 'are nucleotides', '是核苷酸', { x: 54, y: 200, width: 115, height: 22.5 }),
  pair('n1a', '1. Base: Guanine (G), Adenine (A),', '1. 碱基：鸟嘌呤 (G)，腺嘌呤 (A)，', { x: 66, y: 150, width: 215, height: 19 }, { fontSize: 15 }),
  pair('n1b', 'Cytosine (C), or Thymine (T)', '胞嘧啶 (C) 或胸腺嘧啶 (T)', { x: 80, y: 132, width: 185, height: 19 }, { fontSize: 15 }),
  pair('n2', '2. Sugar: deoxyribose', '2. 糖：脱氧核糖', { x: 66, y: 112, width: 145, height: 19 }, { fontSize: 15 }),
  pair('n3', '3. One or more phosphate groups', '3. 一个或多个磷酸基团', { x: 66, y: 92, width: 200, height: 19 }, { fontSize: 15 }),
  // 右侧化学图 OCR 标签：adenine / thymine 正常 10pt，cytosine H 异常高框 28pt！
  pair('ad', 'adenine', '腺嘌呤', { x: 430, y: 310, width: 38, height: 11 }, { layoutType: 'figure-text', fontSize: 11, origin: 'ocr' }),
  pair('th', 'thymine', '胸腺嘧啶', { x: 590, y: 185, width: 38, height: 11 }, { layoutType: 'figure-text', fontSize: 11, origin: 'ocr' }),
  pair('cy', 'cytosine H', '胞嘧啶 H', { x: 430, y: 185, width: 42, height: 28 }, { layoutType: 'title', fontSize: 28, origin: 'ocr' }),
  pair('gu', 'guanine', 'guanine', { x: 590, y: 310, width: 38, height: 11 }, { layoutType: 'figure-text', fontSize: 11, origin: 'ocr' }),
  pair('cn', 'CIN', 'CIN', { x: 530, y: 110, width: 20, height: 10 }, { layoutType: 'figure-text', fontSize: 10, origin: 'ocr' })
]
const cyEst = estimateSourceFontSize(slide3Pairs.find((p) => p.id === 'cy')!)
assert(cyEst < 13, `OCR 异常高框 cytosine H 字号被回正（28pt → ${cyEst.toFixed(1)}pt）`)

const s3Overlays = layoutPageOverlays({ pairs: slide3Pairs, pageWidth: 720, pageHeight: 405, scale: 1 })
assertNoVerticalOverlap(s3Overlays, '编号子列表与化学结构图课件')
const byId3 = new Map(s3Overlays.map((o) => [o.id, o]))
assert(byId3.get('n1b')!.lines === 1, '胞嘧啶 (C) 或胸腺嘧啶 (T) 完整单行显示不丢失 (T)')
assert(
  Math.abs(byId3.get('n1a')!.fontSize - byId3.get('n2')!.fontSize) <= 0.5 &&
    Math.abs(byId3.get('n2')!.fontSize - byId3.get('n3')!.fontSize) <= 0.5,
  '编号列表 1/2/3 字号均衡一致'
)
assert(
  byId3.get('cy')!.fontSize <= byId3.get('ad')!.fontSize * 1.45 && byId3.get('cy')!.fontSize < byId3.get('p1')!.fontSize,
  `胞嘧啶 H 与相邻图内标签比例协调（cy=${byId3.get('cy')!.fontSize.toFixed(1)} vs ad=${byId3.get('ad')!.fontSize.toFixed(1)}）`
)
assert(!byId3.has('gu') && !byId3.has('cn'), '未翻译的 guanine / CIN 自动跳过不盖住化学结构图')

// 5) 画布背景色采样纯函数测试
function makeBuffer(w: number, h: number, fill: [number, number, number]): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = fill[0]
    buf[i * 4 + 1] = fill[1]
    buf[i * 4 + 2] = fill[2]
    buf[i * 4 + 3] = 255
  }
  return buf
}

// 5a) 浅蓝卡片 #dce5f4，夹杂少量深色边框/文字噪点仍准确还原浅蓝 + 深字
const blueBuf = makeBuffer(120, 80, [220, 229, 244])
for (let x = 20; x < 30; x++) {
  const off = (18 * 120 + x) * 4
  blueBuf[off] = 20
  blueBuf[off + 1] = 20
  blueBuf[off + 2] = 20
}
const blueSample = sampleRegionBackground(blueBuf, 120, 80, { x: 20, y: 20, w: 80, h: 24 })
assert(blueSample.bg === '#dce5f4' && blueSample.ink === '#1c1917', `浅蓝卡片背景还原准确（${blueSample.bg} / ${blueSample.ink}）`)

// 5b) 深蓝横幅 #1b365d 自动切换浅色文字保证对比度
const darkBuf = makeBuffer(120, 80, [27, 54, 93])
const darkSample = sampleRegionBackground(darkBuf, 120, 80, { x: 20, y: 20, w: 80, h: 24 })
assert(darkSample.bg === '#1b365d' && darkSample.ink === '#f8fafc', `深色背景自动切换亮字（${darkSample.bg} / ${darkSample.ink}）`)

// 5c) 杂乱高频彩色背景安全回退白底黑字
const noisyBuf = new Uint8ClampedArray(120 * 80 * 4)
for (let y = 0; y < 80; y++) {
  for (let x = 0; x < 120; x++) {
    const off = (y * 120 + x) * 4
    noisyBuf[off] = (x * 37) % 256
    noisyBuf[off + 1] = (y * 53) % 256
    noisyBuf[off + 2] = ((x + y) * 71) % 256
    noisyBuf[off + 3] = 255
  }
}
const noisySample = sampleRegionBackground(noisyBuf, 120, 80, { x: 20, y: 20, w: 80, h: 24 })
assert(noisySample.bg === '#ffffff' && noisySample.ink === '#1c1917', `杂乱位图安全回退白底黑字（${noisySample.bg}）`)

console.log('\nALL PDF LAYOUT SMOKE TESTS PASSED')
