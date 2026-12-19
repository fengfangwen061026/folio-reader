/** 轻量级、零依赖且严格防 XSS 的 Markdown → HTML 渲染器（用于知识库助手气泡） */

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function renderInline(escaped: string): string {
  const inlineCodes: string[] = []
  let s = escaped.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    const idx = inlineCodes.length
    inlineCodes.push(`<code>${code}</code>`)
    return `\u0000IC${idx}\u0000`
  })

  // 安全外链（仅允许 http / https）
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => {
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`
  })

  // 粗体 / 删除线 / 斜体
  s = s.replace(/\*\*([^*\n]+(?:\*(?!\*)[^*\n]+)*)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
  s = s.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>')

  // 出处徽章：[P3 §12] / [§12] / [P3]
  s = s.replace(/\[((?:P\d+\s+)?§\d+(?:[-~]\d+)?|P\d+)\]/g, '<span class="md-ref">$1</span>')

  // 还原行内代码
  s = s.replace(/\u0000IC(\d+)\u0000/g, (_m, idx: string) => inlineCodes[Number(idx)] ?? '')
  return s
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed)
}

function splitTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map((c) => c.trim())
}

export function renderMarkdown(source: string): string {
  if (!source) return ''
  const normalized = source.replace(/\r\n/g, '\n')

  // 1) 提取 fenced code blocks（先转义，避免内部被行内规则误解析）
  const codeBlocks: string[] = []
  const withPlaceholders = normalized.replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)(?:```|$)/g, (_m, lang: string, body: string) => {
    const idx = codeBlocks.length
    const langTag = lang ? `<span class="md-code-lang">${escapeHtml(lang)}</span>` : ''
    const cleanBody = body.replace(/\n$/, '')
    codeBlocks.push(`<pre class="md-pre">${langTag}<code>${escapeHtml(cleanBody)}</code></pre>`)
    return `\n\u0000CB${idx}\u0000\n`
  })

  // 2) 逐行解析块级结构
  const lines = withPlaceholders.split('\n')
  const htmlParts: string[] = []
  let i = 0

  while (i < lines.length) {
    const rawLine = lines[i]
    const trimmed = rawLine.trim()

    if (!trimmed) {
      i++
      continue
    }

    // 代码块占位符
    const cbMatch = trimmed.match(/^\u0000CB(\d+)\u0000$/)
    if (cbMatch) {
      htmlParts.push(codeBlocks[Number(cbMatch[1])] ?? '')
      i++
      continue
    }

    // 分割线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      htmlParts.push('<hr />')
      i++
      continue
    }

    // 标题
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (hMatch) {
      const level = Math.min(4, hMatch[1].length)
      htmlParts.push(`<h${level}>${renderInline(escapeHtml(hMatch[2]))}</h${level}>`)
      i++
      continue
    }

    // 表格
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableCells(trimmed)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableCells(lines[i]))
        i++
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(escapeHtml(h))}</th>`).join('')}</tr></thead>`
      const tbody = rows.length
        ? `<tbody>${rows.map((r) => `<tr>${headers.map((_h, col) => `<td>${renderInline(escapeHtml(r[col] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody>`
        : ''
      htmlParts.push(`<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`)
      continue
    }

    // 引用块
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      htmlParts.push(
        `<blockquote>${quoteLines.map((l) => renderInline(escapeHtml(l))).join('<br />')}</blockquote>`
      )
      continue
    }

    // 无序列表
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''))
        i++
      }
      htmlParts.push(`<ul>${items.map((item) => `<li>${renderInline(escapeHtml(item))}</li>`).join('')}</ul>`)
      continue
    }

    // 有序列表
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''))
        i++
      }
      htmlParts.push(`<ol>${items.map((item) => `<li>${renderInline(escapeHtml(item))}</li>`).join('')}</ol>`)
      continue
    }

    // 普通段落（合并连续非空普通行）
    const paraLines: string[] = []
    while (i < lines.length) {
      const cur = lines[i].trim()
      if (
        !cur ||
        /^\u0000CB\d+\u0000$/.test(cur) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cur) ||
        /^#{1,4}\s+/.test(cur) ||
        /^>\s?/.test(cur) ||
        /^[-*•]\s+/.test(cur) ||
        /^\d+[.)]\s+/.test(cur) ||
        (cur.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break
      }
      paraLines.push(cur)
      i++
    }
    htmlParts.push(`<p>${paraLines.map((l) => renderInline(escapeHtml(l))).join('<br />')}</p>`)
  }

  return htmlParts.join('\n')
}
