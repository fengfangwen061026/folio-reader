// 冒烟测试：逐句切分（句子级联动的基础）
import { splitSentences } from '../../src/main/services/llm.ts'

const assert = (cond: boolean, msg: string) => {
  if (!cond) {
    console.error('FAIL:', msg)
    process.exit(1)
  }
  console.log('PASS:', msg)
}

// 1. 普通两句
const a = splitSentences('Photosynthesis is the process by which plants convert light energy. It takes place in chloroplasts.')
assert(a.length === 2, 'two sentences split')
assert(a[0] === 'Photosynthesis is the process by which plants convert light energy.', 'sentence 1 intact')
assert(a[1] === 'It takes place in chloroplasts.', 'sentence 2 intact')

// 2. 标题整句
const b = splitSentences('# Light Reactions')
assert(b.length === 1 && b[0] === '# Light Reactions', 'heading as single sentence')

// 3. 小数不误切
const c = splitSentences('The value is 3.14 grams. It matters.')
assert(c.length === 2, 'decimal point not treated as sentence end')

// 4. 缩写不误切
const d = splitSentences('Dr. Smith studied photosynthesis. He found it.')
assert(d.length === 2, 'abbreviation Dr. not treated as sentence end')
assert(d[0] === 'Dr. Smith studied photosynthesis.', 'Dr. restored after guard')

// 5. 多句
const e = splitSentences('One. Two. Three.')
assert(e.length === 3, 'three short sentences split')

// 6. 无句末标点
const f = splitSentences('A single sentence without period')
assert(f.length === 1, 'no punctuation -> single sentence')

// 7. 空串
assert(splitSentences('').length === 0, 'empty string -> empty array')

console.log('\nALL SENTENCE SPLIT TESTS PASSED')
