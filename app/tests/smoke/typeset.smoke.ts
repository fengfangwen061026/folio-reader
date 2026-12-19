// 冒烟测试：原位译文排版引擎（纯函数）
import { charWidth, countLines, maxBottom, maxRight, medianFontSize, normalizeFontSize, typeset, type Rect } from '../../src/renderer/src/core/typeset.ts'

const assert = (cond: boolean, msg: string): void => {
  if (!cond) {
    console.error('FAIL:', msg)
    process.exit(1)
  }
  console.log('PASS:', msg)
}

// 宽度估算
assert(charWidth('中', 10) === 10, 'CJK 字符宽 = 1em')
assert(charWidth('，', 10) === 10, '全角标点宽 = 1em')
assert(charWidth('a', 10) < 10 && charWidth('a', 10) > 4, '拉丁字母约 0.5em')
assert(medianFontSize([30, 10, 12], 8) === 12, '页面字号基准使用中位数')
assert(normalizeFontSize(30, 16) === 19.2, '正文异常大字号会被限制')
assert(normalizeFontSize(30, 16, true) === 30, '标题保留字号层级')
assert(normalizeFontSize(7, 16, false, true) === 7, '图内小标签保留自身字号层级')

// 折行
assert(countLines('一二三四五六七八九十', 100, 10) === 1, '10 个汉字正好一行')
assert(countLines('一二三四五六七八九十一', 100, 10) === 2, '11 个汉字折两行')
assert(countLines('一二三四五六七八九十。', 100, 10) === 2, '避头：满行后的句号下推到下一行')
assert(countLines('一二三四五六七八九十，。', 100, 10) === 2, '避头：连续两个标点超出悬挂额度，才折行')
const lw = countLines('The Transformer architecture dominates modern NLP', 80, 10)
assert(lw >= 3, `拉丁长句按单词折行（${lw} 行）`)
assert(countLines('x'.repeat(200), 50, 10) > 4, '超长无空格串会被强制拆行')

const page = { pageW: 600, pageH: 800 }
const box: Rect = { x: 50, y: 100, w: 200, h: 60 }

// 策略 1：短译文原样放下
let r = typeset({ text: '短译文', box, fontSize: 10, obstacles: [], ...page })
assert(r.strategy === 'fit' && r.fontSize === 10, '短译文：原字号放下')

// 策略 2：压缩行距
const mid = '汉'.repeat(62) // 200/10=20 字/行 → 4 行；4*10*1.5=60 刚好 fit？取 66 字 → 4 行
r = typeset({ text: '汉'.repeat(66), box: { ...box, h: 52 }, fontSize: 10, obstacles: [], ...page })
assert(r.strategy === 'tight' && r.lineHeight < 1.5, `压缩行距（lead=${r.lineHeight.toFixed(2)}）`)
void mid

// 策略 3：缩字号
r = typeset({ text: '汉'.repeat(130), box: { ...box, h: 70 }, fontSize: 10, obstacles: [], ...page })
assert(r.strategy === 'shrink' && r.fontSize < 10 && r.fontSize >= 7.5, `缩字号（${r.fontSize}pt）`)

// 策略 4：向下扩展（下方有空白）
r = typeset({ text: '汉'.repeat(220), box, fontSize: 10, obstacles: [], ...page })
assert(r.strategy === 'expand-down' && r.box.h > box.h, `向下扩展（h ${box.h} → ${r.box.h.toFixed(0)}）`)

// 下方有障碍物时不能越过
const below: Rect = { x: 50, y: 170, w: 200, h: 30 }
const mb = maxBottom(box, [below], 800)
assert(mb <= below.y, `向下扩展被下方段落挡住（≤ ${below.y}）`)
r = typeset({ text: '汉'.repeat(220), box, fontSize: 10, obstacles: [below], ...page })
assert(r.box.y + r.box.h <= below.y + 0.01 || r.overflow || r.strategy === 'expand-right', '带障碍时不侵入下方段落')

// 策略 5：向右扩展（右侧有空白，下方被堵死）
// 只堵住本段正下方（x 与本段重叠，但不向右延伸），右侧仍是空白
const wall: Rect = { x: 40, y: 165, w: 210, h: 40 }
const mr = maxRight(box, [], 600)
assert(mr > box.x + box.w, '右侧空白可扩展')
// 下方紧贴障碍物（无法向下），右侧空白 → 只能向右扩
const tight: Rect = { ...box, h: 45 }
const wallTight: Rect = { x: 40, y: tight.y + tight.h + 1, w: 210, h: 40 }
// 160 字：缩到 0.75 倍仍放不下原框，必须向右扩展
r = typeset({ text: '汉'.repeat(160), box: tight, fontSize: 10, obstacles: [wallTight], ...page })
assert(r.strategy === 'expand-right' && r.box.w > box.w, `向右扩展（w ${box.w} → ${r.box.w.toFixed(0)}，字号 ${r.fontSize}）`)
assert(r.box.h === tight.h, '向右扩展不改变高度')

// 右侧有邻栏时不能越界
const rightCol: Rect = { x: 270, y: 90, w: 200, h: 300 }
assert(maxRight(box, [rightCol], 600) <= rightCol.x, '双栏：右扩不越过邻栏')

// 策略 6：兜底溢出
// 兜底场景：下、右都被堵死
r = typeset({ text: '汉'.repeat(2000), box, fontSize: 10, obstacles: [wall, rightCol], ...page })
assert(r.strategy === 'min' && r.overflow, '极端长文本：最小字号 + 标记溢出')
assert(r.fontSize >= 5, '字号不低于下限')

// 标题不缩太小
r = typeset({ text: '汉'.repeat(300), box: { x: 50, y: 100, w: 200, h: 20 }, fontSize: 20, obstacles: [wall, rightCol], isTitle: true, ...page })
assert(r.fontSize >= 20 * 0.75 - 0.01, `标题字号 ≥ 75%（${r.fontSize}）`)

// 回归测试：底部已轻微重叠的下一行仍必须拦截向下扩展（不能直接穿透下行）
const line1: Rect = { x: 50, y: 100, w: 200, h: 25 }
const overlappingLine2: Rect = { x: 50, y: 121, w: 180, h: 25 }
assert(maxBottom(line1, [{ ...line1 }, overlappingLine2], 800) <= overlappingLine2.y, '克隆自身被正确排除且重叠下行仍会截停 maxBottom')

// 回归测试：单行短尾框（如 DNA (helix) → DNA（螺旋））优先在同栏内向右扩展，不畸形折成两行
const narrowTail: Rect = { x: 60, y: 200, w: 72, h: 20 }
r = typeset({
  text: 'DNA（螺旋）',
  box: narrowTail,
  fontSize: 15,
  sourceLines: 1,
  obstacles: [{ ...narrowTail }],
  pageW: 600,
  pageH: 800,
  preferRightExpand: true,
  preferredMaxRight: 280
})
assert(r.lines === 1 && r.box.w > narrowTail.w && r.box.x + r.box.w <= 280, `单行短尾框优先同栏右扩不折行（lines=${r.lines}, w=${r.box.w}）`)

// 回归测试：已到达栏右边界的单行框微超宽时，优先在栏内轻度微缩，不突兀越出栏/卡片右缘
const colEdgeLine: Rect = { x: 40, y: 240, w: 150, h: 20 }
r = typeset({
  text: '一二三四五六七八九十一',
  box: colEdgeLine,
  fontSize: 15,
  sourceLines: 1,
  obstacles: [{ ...colEdgeLine }],
  pageW: 600,
  pageH: 800,
  preferRightExpand: true,
  preferredMaxRight: 190
})
assert(r.lines === 1 && r.box.x + r.box.w <= 190 && r.fontSize < 15, `栏右边界处微超宽优先栏内轻缩（w=${r.box.w}, fs=${r.fontSize}）`)

// 回归测试：Chromium 严格避头不假定行尾标点可悬挂在容器外
assert(countLines('一二三四五六七八九十。', 100, 10) === 2, '浏览器避头下推，不低估行数')

// 回归测试：极小徽标字号（< 6px）不被强行放大到 6px 导致重叠
r = typeset({
  text: '国际创新药学院',
  box: { x: 480, y: 740, w: 80, h: 4.5 },
  fontSize: 3.6,
  sourceLines: 1,
  obstacles: [],
  ...page
})
assert(r.fontSize <= 4, `极小字号保持紧凑不强行膨胀到 6px（${r.fontSize}）`)

console.log('\nALL TYPESET SMOKE TESTS PASSED')
