// 冒烟测试：EPUB 解析（构造最小 epub，不启动 Electron）
import JSZip from 'jszip'
import { mkdirSync, writeFileSync } from 'node:fs'
import { extractEpubText } from '../../src/main/parsers/epub.ts'

const assert = (cond: boolean, msg: string) => {
  if (!cond) {
    console.error('FAIL:', msg)
    process.exit(1)
  }
  console.log('PASS:', msg)
}

// 构造最小 EPUB
const zip = new JSZip()
zip.file('mimetype', 'application/epub+zip')
zip.file(
  'META-INF/container.xml',
  `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`
)
zip.file(
  'OEBPS/content.opf',
  `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata><dc:title>Photosynthesis &amp; Light</dc:title></metadata>
  <manifest>
    <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>`
)
zip.file(
  'OEBPS/ch1.xhtml',
  `<html><body>
<h1>Chapter One</h1>
<p>Photosynthesis is the process by which green plants transform light energy.</p>
<p>It takes place in the <em>chloroplasts</em> of leaf cells.</p>
</body></html>`
)
zip.file(
  'OEBPS/ch2.xhtml',
  `<html><body>
<h1>Chapter Two</h1>
<p>Chlorophyll absorbs light most strongly in the blue and red parts.</p>
</body></html>`
)

const buf = await zip.generateAsync({ type: 'nodebuffer' })
mkdirSync('/tmp/reader-test', { recursive: true })
writeFileSync('/tmp/reader-test/sample.epub', buf)

const { title, paragraphs } = await extractEpubText('/tmp/reader-test/sample.epub')
console.log('title:', JSON.stringify(title))
console.log('paragraphs:', paragraphs.length)
paragraphs.forEach((p, i) => console.log(`[${i}] ${p}`))

assert(title === 'Photosynthesis & Light', 'title decoded from dc:title (entity &amp; → &)')
assert(paragraphs.length === 5, '5 paragraphs (h1 + 2p + h1 + 1p)')
assert(paragraphs[0] === 'Chapter One', 'chapter heading extracted')
assert(paragraphs[1] === 'Photosynthesis is the process by which green plants transform light energy.', 'p1 text clean (no tags)')
assert(paragraphs[2] === 'It takes place in the chloroplasts of leaf cells.', 'inline tags stripped, text joined')
assert(paragraphs.some((p) => p === 'Chlorophyll absorbs light most strongly in the blue and red parts.'), 'chapter 2 content')
assert(!paragraphs.some((p) => p.includes('<') || p.includes('&')), 'no raw markup or entities left')

console.log('\nALL EPUB SMOKE TESTS PASSED')
