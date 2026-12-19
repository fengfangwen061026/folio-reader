// 冒烟测试：parseDocument 分段逻辑（不启动 Electron）
import { parseDocument } from '../../src/main/parsers/text.ts'

const sample = `# Photosynthesis Review

Photosynthesis is the process by which green plants transform light energy into chemical energy.

## Light Reactions

The light-dependent reactions capture photon energy and use it to split water molecules, releasing oxygen as a by-product. This happens in the thylakoid membranes.

The energy is stored temporarily in ATP and NADPH.

Short one.

## Calvin Cycle

${'This is a very long paragraph about the Calvin cycle. '.repeat(40)}
`

const { title, paragraphs } = parseDocument(sample, '/test/sample.md')
console.log('title:', JSON.stringify(title))
console.log('paragraph count:', paragraphs.length)
paragraphs.forEach((p, i) => console.log(`[${i}] (${p.length}字) ${p.slice(0, 60).replace(/\n/g, ' ')}...`))

// 断言
const assert = (cond: boolean, msg: string) => {
  if (!cond) {
    console.error('FAIL:', msg)
    process.exit(1)
  }
}
assert(title === 'Photosynthesis Review', 'title should come from first # heading')
assert(paragraphs.length >= 5, 'should have at least 5 paragraphs')
assert(paragraphs.some((p) => p.startsWith('## Light Reactions')), 'headings preserved')
assert(paragraphs.every((p) => p.length <= 950), 'no paragraph exceeds ~900 chars')
assert(paragraphs.some((p) => p.includes('Short one.')), 'short paragraph merged into previous')
console.log('\nALL SMOKE TESTS PASSED')
