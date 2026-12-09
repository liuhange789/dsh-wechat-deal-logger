import { formatDate, parseDate } from './dates.js'

/** 成交/价格信号词，按长度优先匹配，避免「报价」和「报个价」重复计数。 */
export const SIGNAL_WORDS = [
  '报个价',
  '报价',
  '价格',
  '多少钱',
  '怎么卖',
  '就这么定',
  '定了',
  '确认',
  '成交',
  '要了',
  '来一份',
  '订金',
  '定金',
  '尾款',
  '货款',
  '包邮',
  '可以',
]

const PRICE_WORDS = ['报个价', '报价', '价格', '单价', '总价', '多少钱', '怎么卖', '价', '费用']

const SELF_NAMES = new Set(['我', '本人', '自己', '我方', '这边', '我们'])

const LABEL_NAMES = new Set([
  '对方',
  '客户',
  '商家',
  '卖家',
  '买家',
  '供应商',
  '时间',
  '地点',
  '金额',
  '备注',
  '事项',
  '价格',
  '报价',
  '上午',
  '下午',
  '晚上',
])

const MONEY_SOURCE = String.raw`(?:人民币|RMB|CNY|¥|￥)\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(万|千|w|k|元|块)?|(\d+(?:,\d{3})*(?:\.\d+)?)\s*(万|千|w|k|元|块)`

const UNIT_MULTIPLIER = { 万: 10000, 千: 1000, w: 10000, k: 1000 }

const NON_MONEY_PATTERNS = [
  /\d{4}\s*[-\/.年]\s*\d{1,2}\s*[-\/.月]\s*\d{1,2}\s*日?/g,
  /\d{1,2}\s*月\s*\d{1,2}\s*[日号]/g,
  /(?<!\d)\d{1,2}\/\d{1,2}(?!\d)/g,
  /(?<!\d)1[3-9]\d{9}(?!\d)/g,
  /\d+(?:\.\d+)?\s*%/g,
  /\d+(?:\.\d+)?\s*(?:个|件|台|套|箱|只|张|份|袋|瓶|盒|双|批|次|人|天|年|月|岁)/g,
]

const DATE_PATTERNS = [
  /\d{4}\s*[-\/.年]\s*\d{1,2}\s*[-\/.月]\s*\d{1,2}\s*日?/g,
  /\d{1,2}\s*月\s*\d{1,2}\s*[日号]/g,
  /(?<!\d)\d{1,2}\/\d{1,2}(?!\d)/g,
  /(大后天|后天|明天|今天|昨天)/g,
  /((?:本|下|上)?周[一二三四五六日天])/g,
  /(本月底|下月底|月底)/g,
]

function moneyRegex() {
  return new RegExp(MONEY_SOURCE, 'gi')
}

function maskRanges(text, ranges) {
  if (!ranges.length) return text
  const chars = text.split('')
  for (const range of ranges) {
    for (let i = range.start; i < range.end && i < chars.length; i += 1) {
      chars[i] = ' '
    }
  }
  return chars.join('')
}

function collectMatches(text, regex, onMatch) {
  regex.lastIndex = 0
  let match = regex.exec(text)
  while (match) {
    onMatch(match, match.index)
    if (match[0].length === 0) regex.lastIndex += 1
    match = regex.exec(text)
  }
}

function findDateMention(text, base) {
  const mentions = []
  for (const pattern of DATE_PATTERNS) {
    collectMatches(text, pattern, (match, index) => {
      mentions.push({
        start: index,
        end: index + match[0].length,
        token: match[0],
        date: parseDate(match[0].replace(/\s+/g, ''), base),
      })
    })
  }
  if (!mentions.length) return { token: '', text: '', date: null, spans: [] }
  mentions.sort((a, b) => a.start - b.start || b.end - a.end)
  const first = mentions.find((mention) => mention.date) ?? mentions[0]
  return { token: first.token, text: first.token, date: first.date, spans: mentions }
}

function detectSignals(text) {
  const hits = []
  for (const word of SIGNAL_WORDS) {
    const index = text.indexOf(word)
    if (index >= 0) hits.push({ word, index })
  }
  hits.sort((a, b) => a.index - b.index)
  return hits.map((hit) => hit.word)
}

function splitTag(rawInput) {
  const lines = rawInput.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^\s*(?:对方|客户|商家|卖家|供应商)\s*[:：]\s*(.+?)\s*$/)
    if (match && match[1]) {
      const name = cleanName(match[1])
      if (name) {
        const bodyLines = lines.slice()
        bodyLines.splice(i, 1)
        return { name, body: bodyLines.join('\n') }
      }
    }
  }
  return { name: '', body: rawInput }
}

function cleanName(value) {
  let name = String(value ?? '').trim()
  name = name.replace(/^[\s：:，,。]+|[\s：:，,。]+$/g, '')
  name = name.replace(/(?:那边|这边)$/g, '')
  return Array.from(name).slice(0, 20).join('')
}

function detectCounterparty(rawInput, tagName) {
  if (tagName) return tagName

  const customer = rawInput.match(/客户\s*([\u4e00-\u9fa5]{2,8})/)
  if (customer && !LABEL_NAMES.has(customer[1]) && !/^(那边|这边|要求|需要|反馈|确认)/.test(customer[1])) {
    return cleanName(customer[1])
  }

  const withWhom = rawInput.match(
    /和\s*([\u4e00-\u9fa5A-Za-z0-9]{2,12}?)(?:谈|说|聊|定|确认|买|要|那边|这边|，|,|。|\s|$)/,
  )
  if (withWhom) {
    const name = withWhom[1]
    if (name.length >= 2 && !LABEL_NAMES.has(name) && !SELF_NAMES.has(name)) return cleanName(name)
  }

  for (const line of rawInput.split(/\r?\n/)) {
    const match = line.match(/^\s*([^\s：:，,]{1,12})\s*[：:]/)
    if (!match) continue
    const name = match[1].trim()
    if (SELF_NAMES.has(name) || LABEL_NAMES.has(name)) continue
    if (SIGNAL_WORDS.includes(name) || PRICE_WORDS.includes(name)) continue
    if (/^\d+$/.test(name)) continue
    return cleanName(name)
  }

  return '未识别对方'
}

function collectAmounts(maskedText) {
  const candidates = []
  collectMatches(maskedText, moneyRegex(), (match, index) => {
    const numberText = match[1] ?? match[3]
    const unit = (match[2] ?? match[4] ?? '').toLowerCase()
    const value = Number(String(numberText).replace(/,/g, ''))
    if (!Number.isFinite(value)) return
    const amount = value * (UNIT_MULTIPLIER[unit] ?? 1)
    if (amount <= 0) return
    candidates.push({
      amount,
      currency: 'CNY',
      start: index,
      end: index + match[0].length,
      raw: match[0].trim(),
      unit,
    })
  })
  return candidates
}

function pricePositions(text) {
  const positions = []
  for (const word of PRICE_WORDS) {
    let from = 0
    while (from < text.length) {
      const index = text.indexOf(word, from)
      if (index < 0) break
      positions.push({ start: index, end: index + word.length })
      from = index + word.length
    }
  }
  return positions
}

function distanceToPrice(candidate, positions) {
  if (!positions.length) return Number.POSITIVE_INFINITY
  let best = Number.POSITIVE_INFINITY
  for (const position of positions) {
    if (position.end <= candidate.start) best = Math.min(best, candidate.start - position.end)
    else if (position.start >= candidate.end) best = Math.min(best, position.start - candidate.end)
    else best = 0
  }
  return best
}

function pickAmount(maskedText) {
  const candidates = collectAmounts(maskedText)
  if (!candidates.length) return { amount: null, currency: 'CNY', quote: '', candidates: [] }
  const positions = pricePositions(maskedText)
  let best
  if (positions.length) {
    best = candidates.slice().sort((a, b) => {
      const da = distanceToPrice(a, positions)
      const db = distanceToPrice(b, positions)
      if (da !== db) return da - db
      if (b.amount !== a.amount) return b.amount - a.amount
      return b.start - a.start
    })[0]
  } else {
    best = candidates.slice().sort((a, b) => b.amount - a.amount || b.start - a.start)[0]
  }
  const distinct = [...new Set(candidates.map((candidate) => candidate.amount))]
  return {
    amount: best.amount,
    currency: best.currency,
    quote: best.raw,
    candidates,
    picked: best,
    multiple: distinct.length > 1,
    distinct,
  }
}

function sentenceAt(text, index) {
  if (!text) return ''
  const delimiters = /[。！？!?；;\n]/
  const position = Math.max(0, Math.min(index, text.length - 1))
  let start = position
  while (start > 0 && !delimiters.test(text[start - 1])) start -= 1
  let end = position
  while (end < text.length && !delimiters.test(text[end])) end += 1
  return text.slice(start, end).trim()
}

function buildItem(sentence, dateToken) {
  let out = String(sentence ?? '').trim()
  const speaker = out.match(/^\s*([^\s：:，,]{1,12})\s*[：:]\s*/)
  if (speaker) {
    const label = speaker[1]
    const keep = SIGNAL_WORDS.includes(label) || PRICE_WORDS.includes(label) || LABEL_NAMES.has(label)
    if (!keep) out = out.slice(speaker[0].length)
  }
  out = out.replace(moneyRegex(), ' ')
  if (dateToken) out = out.split(dateToken).join(' ')
  out = out.replace(/[，,。.；;：:、!?！？\s]+/g, ' ').trim()
  if (!out) return '未命名交易'
  const chars = Array.from(out)
  return chars.length > 40 ? chars.slice(0, 40).join('') : out
}

/**
 * Parse a manually pasted WeChat excerpt into a structured deal memo.
 * Never reads WeChat itself; the caller supplies the text.
 */
export function parseDeal(input, options = {}) {
  // A pasted excerpt is at most a few screens. Cap the parse input so a huge
  // accidental paste cannot stall the regex pipeline.
  const rawInput = String(input ?? '').slice(0, 20000)
  const now = options.now instanceof Date ? options.now : new Date()
  const createdAt = options.createdAt ?? now.toISOString()
  const rawExcerpt = rawInput.slice(0, 4000)
  const tag = splitTag(rawInput)
  const body = tag.body

  const dateMention = findDateMention(body, now)
  const masked = maskRanges(body, [
    ...dateMention.spans,
    ...(() => {
      const ranges = []
      for (const pattern of NON_MONEY_PATTERNS) {
        collectMatches(body, pattern, (match, index) => {
          ranges.push({ start: index, end: index + match[0].length })
        })
      }
      return ranges
    })(),
  ])

  const money = pickAmount(masked)
  const counterparty = detectCounterparty(body || rawInput, tag.name)
  const signals = detectSignals(rawInput)

  let keySentence = ''
  let keyIndex = -1
  if (money.picked) {
    keyIndex = money.picked.start
    keySentence = sentenceAt(body, money.picked.start)
  }
  if (!keySentence && signals.length) {
    keyIndex = rawInput.indexOf(signals[0])
    keySentence = sentenceAt(body, keyIndex >= 0 ? keyIndex : 0)
  }
  if (!keySentence) {
    keySentence = body.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? ''
    keyIndex = 0
  }

  let quoteText = keySentence.slice(0, 160)
  if (money.multiple) {
    const note = `（原文含多个金额，已取 ${money.quote}）`
    quoteText = `${quoteText}${note}`.slice(0, 200)
  }

  const item = buildItem(keySentence, dateMention.text)
  const dealTime = dateMention.date ? formatDate(dateMention.date) : ''

  let confidence = 0.3
  if (money.amount !== null) confidence += 0.3
  if (signals.length) confidence += 0.2
  if (dealTime) confidence += 0.1
  if (counterparty !== '未识别对方') confidence += 0.1
  if (signals.length >= 2) confidence += 0.05
  confidence = Math.min(1, Math.round(confidence * 100) / 100)

  return {
    counterparty,
    item,
    amount: money.amount,
    currency: money.currency,
    dealTime,
    quoteText,
    rawExcerpt,
    createdAt,
    confidence,
    signals,
    amountCandidates: money.candidates.map((candidate) => candidate.amount),
    timeRecognized: Boolean(dealTime),
    keyIndex,
  }
}

export { formatDate, parseDate }
