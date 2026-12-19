import { basename } from 'node:path'

/**
 * 纯文本 / Markdown 分段解析：
 * 1) 按空行分段并过滤分隔线
 * 2) 合并过短的非标题段到前一段
 * 3) 超长段按句末边界切分，保护翻译质量与 token 预算
 */
export function parseDocument(raw: string, sourcePath: string): { title: string; paragraphs: string[] } {
  const text = raw.replace(/\r\n/g, '\n')

  // 1) 按空行分段，过滤空白与纯分隔符段
  const paras = text
    .split(/\n\s*\n+/)
    .map((s) => s.trim())
    .filter((s) => s && !/^[-=_*·#\s]+$/.test(s))

  // 2) 合并过短段（非标题）到前一段
  const merged: string[] = []
  for (const p of paras) {
    const isHeading = /^#{1,6}\s/.test(p)
    if (!isHeading && p.length < 40 && merged.length > 0) {
      merged[merged.length - 1] += '\n\n' + p
    } else {
      merged.push(p)
    }
  }

  // 3) 超长段按句号边界切分（保护 token 预算与翻译质量）
  const final: string[] = []
  for (const p of merged) {
    if (p.length <= 900) {
      final.push(p)
      continue
    }
    const sentences = p.split(/(?<=[.!?])\s+/)
    let buf = ''
    for (const s of sentences) {
      if (buf && (buf + ' ' + s).length > 900) {
        final.push(buf.trim())
        buf = s
      } else {
        buf = buf ? buf + ' ' + s : s
      }
    }
    if (buf.trim()) final.push(buf.trim())
  }

  let title = basename(sourcePath)
  const firstHeading = merged.find((p) => /^#\s+/.test(p))
  if (firstHeading) title = firstHeading.replace(/^#\s+/, '')

  return { title, paragraphs: final }
}
