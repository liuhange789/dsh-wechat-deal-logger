import test from 'node:test'
import assert from 'node:assert/strict'
import { parseDeal, SIGNAL_WORDS } from '../src/core/parser.js'
import { parseDate, formatDate } from '../src/core/dates.js'
import { parseMoney, formatMoney } from '../src/core/money.js'

const BASE = new Date(2026, 11, 7) // 2026-12-07, Monday

function parse(text) {
  return parseDeal(text, { now: BASE, createdAt: '2026-12-07T10:00:00.000Z' })
}

test('money variants: 万 / w / 元 / 块 / k / currency prefix', () => {
  assert.equal(parse('报价3.2万，可以').amount, 32000)
  assert.equal(parse('这个1.2w成交').amount, 12000)
  assert.equal(parse('32000元包邮').amount, 32000)
  assert.equal(parse('1200块要了').amount, 1200)
  assert.equal(parse('单价1.5k').amount, 1500)
  assert.equal(parse('￥1,200.50 确认').amount, 1200.5)
  assert.equal(parseMoney('RMB 8000'), 8000)
  assert.equal(formatMoney(32000), '3.2万元')
})

test('money extraction excludes dates, phones, percentages and quantities', () => {
  const deal = parse('电话13800138000，数量3个，涨了85%，12月8日发货')
  assert.equal(deal.amount, null)
  assert.equal(deal.amountCandidates.length, 0)
})

test('multiple amounts prefer the one near a price word and mark the pick', () => {
  const deal = parse('A款报价1万，B款报价3.2万')
  assert.equal(deal.amount, 32000)
  assert.match(deal.quoteText, /多个金额/)
  assert.match(deal.quoteText, /3\.2万/)
})

test('dates resolve relative and absolute mentions from the archive date', () => {
  assert.equal(formatDate(parseDate('明天', BASE)), '2026-12-08')
  assert.equal(formatDate(parseDate('本周一', BASE)), '2026-12-07')
  assert.equal(formatDate(parseDate('12月8日', BASE)), '2026-12-08')
  assert.equal(formatDate(parseDate('12/8', BASE)), '2026-12-08')
  assert.equal(formatDate(parseDate('月底', BASE)), '2026-12-31')
  assert.equal(parse('报价3.2万，明天发货').dealTime, '2026-12-08')
  assert.equal(parse('报价3.2万，本周一签').dealTime, '2026-12-07')
  assert.equal(parse('报价3.2万，12月8日发货').dealTime, '2026-12-08')
  assert.equal(parse('报价3.2万').dealTime, '')
})

test('counterparty comes from tag, 客户X, 和X or speaker lines', () => {
  assert.equal(parse('对方: 张总\n张总：报价3.2万').counterparty, '张总')
  assert.equal(parse('客户李经理：这批货多少钱？3.2万可以').counterparty, '李经理')
  assert.equal(parse('和华东建材谈好了，报价3.2万').counterparty, '华东建材')
  assert.equal(parse('张总：报价3.2万，明天发货').counterparty, '张总')
  assert.equal(parse('报价3.2万').counterparty, '未识别对方')
})

test('signal words are recorded in order of appearance', () => {
  const deal = parse('张总：这个多少钱？报价3.2万\n我：可以，就这么定')
  assert.ok(deal.signals.includes('多少钱'))
  assert.ok(deal.signals.includes('报价'))
  assert.ok(deal.signals.includes('可以'))
  assert.ok(deal.signals.includes('就这么定'))
  assert.ok(SIGNAL_WORDS.includes('定金'))
  assert.ok(deal.confidence >= 0.8 && deal.confidence <= 1)
})

test('structured fields include memo, quote, raw excerpt and archive time', () => {
  const text = '对方: 张总\n张总：这款岩板报价3.2万，包邮\n我：可以，就这么定，12月8日发货'
  const deal = parse(text)
  assert.equal(deal.counterparty, '张总')
  assert.equal(deal.amount, 32000)
  assert.equal(deal.currency, 'CNY')
  assert.equal(deal.dealTime, '2026-12-08')
  assert.match(deal.item, /岩板/)
  assert.ok(Array.from(deal.item).length <= 40)
  assert.match(deal.quoteText, /3\.2万/)
  assert.equal(deal.rawExcerpt, text)
  assert.equal(deal.createdAt, '2026-12-07T10:00:00.000Z')
  assert.ok(deal.confidence > 0 && deal.confidence <= 1)
  assert.ok(Array.isArray(deal.signals))
})

test('multi-line paste keeps the raw excerpt and picks the price sentence', () => {
  const text = '张总：在吗\n张总：这个报价32000元，包邮\n我：可以\n我：明天发货'
  const deal = parse(text)
  assert.equal(deal.amount, 32000)
  assert.match(deal.quoteText, /报价32000元/)
  assert.match(deal.rawExcerpt, /在吗/)
  assert.equal(deal.rawExcerpt.split('\n').length, 4)
})

test('no amount or no signal degrades with explicit defaults', () => {
  const noAmount = parse('张总：货收到了')
  assert.equal(noAmount.amount, null)
  assert.equal(noAmount.dealTime, '')
  assert.equal(noAmount.counterparty, '张总')
  assert.equal(noAmount.item, '货收到了')
  assert.deepEqual(noAmount.signals, [])

  const empty = parse('就这个吧')
  assert.equal(empty.amount, null)
  assert.equal(empty.counterparty, '未识别对方')
  assert.ok(empty.item.length > 0)
  assert.ok(empty.confidence < 0.6)
})

test('raw excerpt is capped at 4000 characters', () => {
  const long = `报价3.2万，可以。${'聊天内容'.repeat(1200)}`
  const deal = parse(long)
  assert.equal(deal.rawExcerpt.length, 4000)
  assert.ok(long.length > 4000)
})
