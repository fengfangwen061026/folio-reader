import JSZip from 'jszip'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

/**
 * EPUB 解析：解压 → OPF/spine → 按阅读顺序提取 XHTML 文本层
 */

export async function extractEpubText(path: string): Promise<{ title: string; paragraphs: string[] }> {
  const zip = await JSZip.loadAsync(readFileSync(path))

  // 1. container.xml → OPF 路径
  const container = await zip.file('META-INF/container.xml')?.async('string')
  const opfPath = container?.match(/full-path="([^"]+)"/)?.[1]
  if (!opfPath) throw new Error('EPUB 结构异常：container.xml 中找不到 OPF 路径')
  const opf = await zip.file(opfPath)?.async('string')
  if (!opf) throw new Error(`EPUB 结构异常：找不到 ${opfPath}`)

  // 2. manifest：id → href
  const manifest = new Map<string, string>()
  const itemRe = /<item\b[^>]*>/g
  let m: RegExpExecArray | null
  while ((m = itemRe.exec(opf))) {
    const id = m[0].match(/id="([^"]+)"/)?.[1]
    const href = m[0].match(/href="([^"]+)"/)?.[1]
    if (id && href) manifest.set(id, decodeEntities(href))
  }

  // 3. spine：阅读顺序
  const spineIds = [...opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)].map((x) => x[1])

  // 4. 标题
  const rawTitle = opf.match(/<dc:title>([\s\S]*?)<\/dc:title>/)?.[1]?.trim()
  const title = rawTitle ? decodeEntities(rawTitle) : basename(path)

  // 5. 逐章提取
  const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : ''
  const paragraphs: string[] = []
  for (const id of spineIds) {
    const href = manifest.get(id)
    if (!href) continue
    const html = await zip.file(base + href)?.async('string')
    if (!html) continue
    paragraphs.push(...htmlToParagraphs(html))
  }
  if (paragraphs.length === 0) throw new Error('EPUB 未提取到文本')
  return { title, paragraphs }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

function htmlToParagraphs(html: string): string[] {
  const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? html
  const blocks = body.split(/<\/?(?:p|div|h[1-6]|li|blockquote|section|article|br|tr)\b[^>]*>/i)
  return blocks
    .map((b) => decodeEntities(b.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim())
    .filter((b) => b.length > 0)
}
