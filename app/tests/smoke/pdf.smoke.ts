// 冒烟测试：PDF 文本层提取（不启动 Electron）
import { dropNoise, extractPdfText, isAlreadyChineseOcr } from '../../src/main/parsers/pdf.ts'
import { mkdirSync, writeFileSync } from 'node:fs'

function makePdf(): Buffer {
  const lines = [
    { text: 'Photosynthesis Review', y: 720 },
    { text: 'Photosynthesis is the process by which green plants transform light energy', y: 690 },
    { text: 'algae, and certain bacteria transform light energy', y: 672 },
    { text: 'into chemical energy stored in glucose.', y: 654 },
    { text: 'The reaction takes place inside organelles called chloroplasts', y: 600 },
    { text: 'cells of leaves.', y: 582 }
  ]
  const esc = (s: string): string => s.replace(/([\\()])/g, '\\$1')
  const stream = lines.map((line) => `BT /F1 12 Tf 72 ${line.y} Td (${esc(line.text)}) Tj ET`).join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(pdf))
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i < offsets.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'binary')
}

const assert = (cond: boolean, msg: string) => {
  if (!cond) {
    console.error('FAIL:', msg)
    process.exit(1)
  }
  console.log('PASS:', msg)
}

mkdirSync('/tmp/reader-test', { recursive: true })
writeFileSync('/tmp/reader-test/sample.pdf', makePdf())
const { title, paragraphs, pages } = await extractPdfText('/tmp/reader-test/sample.pdf')

console.log('title:', JSON.stringify(title))
console.log('paragraphs:', paragraphs.length)
paragraphs.forEach((p, i) => console.log(`[${i}] ${p}`))

assert(title === 'Photosynthesis Review', 'title extracted from first short paragraph')
assert(pages?.length === 1 && pages[0].width === 612 && pages[0].height === 792, 'page dimensions retained for PDF canvas rendering')
assert(paragraphs.length === 6, 'each PDF text line remains an independent translation unit')
assert(paragraphs[0] === 'Photosynthesis Review', 'title line as its own text unit')
assert(paragraphs[1].includes('Photosynthesis is the process by which green plants'), 'line 1 preserved')
assert(paragraphs[2].includes('algae, and certain bacteria transform light energy'), 'line 2 preserved')
assert(paragraphs[3].includes('into chemical energy stored in glucose.'), 'line 3 preserved')
assert(paragraphs[4].includes('The reaction takes place inside organelles called chloroplasts'), 'line 4 preserved')
assert(paragraphs[5].includes('cells of leaves.'), 'line 5 preserved')
assert(!paragraphs.some((p) => p.includes('  ')), 'no double spaces in joined text')

// OCR 纯中文跳过与跨页固定角落微小徽标过滤
assert(isAlreadyChineseOcr('国际创新药学院'), 'pure Chinese OCR badge detected')
assert(!isAlreadyChineseOcr('Bacterial genome'), 'English text not flagged as Chinese')
assert(!isAlreadyChineseOcr('DNA 碱基对'), 'mixed English-Chinese text not skipped')

const slidePages = [1, 2, 3].map((page) => ({ page, width: 720, height: 405 }))
const noisyParas = [
  // 跨 3 页出现在右下角同一槽位的微小徽标（即使 OCR 字形略有抖动）
  { bbox: { x: 610, y: 18, width: 85, height: 5, page: 1 }, text: 'INTERNATIONAL COLLEGE', fontSize: 5, layoutType: 'figure-text' as const },
  { bbox: { x: 611, y: 18, width: 85, height: 5, page: 2 }, text: 'INTERNATIONAL COLLECE', fontSize: 5, layoutType: 'figure-text' as const },
  { bbox: { x: 609, y: 19, width: 85, height: 5, page: 3 }, text: 'INTERNATlONAL COLLEGE', fontSize: 5, layoutType: 'figure-text' as const },
  // 仅出现于单页底部的参考文献引用应保留
  { bbox: { x: 380, y: 24, width: 220, height: 6, page: 2 }, text: 'Ref: Prokaryotic genome structure', fontSize: 6, layoutType: 'figure-text' as const },
  // 正文应保留
  { bbox: { x: 45, y: 250, width: 240, height: 22, page: 2 }, text: 'Bacterial genome', fontSize: 18, layoutType: 'text' as const }
]
const cleaned = dropNoise(noisyParas, slidePages)
assert(cleaned.length === 2, `repeated corner micro-logo dropped while keeping ref and body (${cleaned.length})`)
assert(cleaned.some((p) => p.text.startsWith('Ref:')), 'single-page bottom reference preserved')

console.log('\nALL PDF SMOKE TESTS PASSED')
