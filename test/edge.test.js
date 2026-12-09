import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseDeal } from '../src/core/parser.js'
import { formatDate, parseDate } from '../src/core/dates.js'
import { parseMoney } from '../src/core/money.js'
import { DealStore } from '../src/core/store.js'
import { apply } from '../src/index.js'

const BASE = new Date(2026, 11, 7)

test('empty or whitespace input degrades to defaults instead of throwing', () => {
  for (const text of ['', '   ', '\n\n']) {
    const deal = parseDeal(text, { now: BASE })
    assert.equal(deal.amount, null)
    assert.equal(deal.counterparty, '未识别对方')
    assert.ok(deal.item)
  }
})

test('huge pasted text is capped and parsed quickly', () => {
  const huge = `报价3.2万，可以。${'聊天内容'.repeat(50000)}`
  const started = Date.now()
  const deal = parseDeal(huge, { now: BASE })
  const elapsed = Date.now() - started
  assert.equal(deal.amount, 32000)
  assert.equal(deal.rawExcerpt.length, 4000)
  assert.ok(elapsed < 2000, `parse took ${elapsed}ms`)
})

test('money units and accounting negatives parse consistently', () => {
  assert.equal(parseMoney('3.2万元'), 32000)
  assert.equal(parseMoney('RMB 8,000'), 8000)
  assert.equal(parseMoney('2千'), 2000)
  assert.equal(parseMoney('(1,000)元'), -1000)
  assert.ok(Number.isNaN(parseMoney('未定')))
})

test('month-boundary dates and ISO datetimes keep the written day', () => {
  assert.equal(formatDate(parseDate('11月30日', BASE)), '2026-11-30')
  assert.equal(formatDate(parseDate('12月1日', BASE)), '2026-12-01')
  assert.equal(formatDate(parseDate('2026-12-01T00:30:00Z')), '2026-12-01')
  assert.equal(parseDeal('报价3.2万，12月1日发货', { now: BASE }).dealTime, '2026-12-01')
})

test('search treats % and _ as literals and finds amounts', () => {
  const store = new DealStore(':memory:').open()
  try {
    store.insert({
      counterparty: '张总',
      item: '岩板一批',
      amount: 32000,
      dealTime: '2026-12-08',
      quoteText: '报价3.2万',
      rawExcerpt: '张总：报价3.2万',
      createdAt: '2026-12-07T10:00:00.000Z',
      confidence: 0.9,
      signals: ['报价'],
    })
    assert.equal(store.search('%').length, 0)
    assert.equal(store.search('_').length, 0)
    assert.equal(store.search('32000').length, 1)
    assert.equal(store.search('岩板').length, 1)
  } finally {
    store.close()
  }
})

test('roughly a thousand inserts stay fast and searchable', () => {
  const store = new DealStore(':memory:').open()
  try {
    const started = Date.now()
    for (let index = 0; index < 1000; index += 1) {
      store.insert({
        counterparty: `客户${index}`,
        item: `货品${index}`,
        amount: 100 + index,
        dealTime: '2026-12-08',
        quoteText: `报价${100 + index}元`,
        rawExcerpt: `客户${index}：报价${100 + index}元`,
        createdAt: '2026-12-07T10:00:00.000Z',
        confidence: 0.8,
        signals: ['报价'],
      })
    }
    const elapsed = Date.now() - started
    assert.equal(store.count(), 1000)
    assert.equal(store.search('客户999').length, 1)
    assert.ok(elapsed < 5000, `inserts took ${elapsed}ms`)
  } finally {
    store.close()
  }
})

test('empty commands return usage instead of errors', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'deal-edge-'))
  try {
    const commands = new Map()
    const ctx = {
      log() {},
      commands: { register: (definition) => { commands.set(definition.name, definition); return () => {} } },
      tools: { register: () => () => {} },
    }
    const dispose = apply(ctx, { dataDir: dir })
    const logged = await commands.get('deal-log').handler({ rawInput: '   ' })
    assert.equal(logged.kind, 'success')
    assert.match(logged.text, /用法/)
    const found = await commands.get('deal-find').handler({ rawInput: '' })
    assert.match(found.text, /用法/)
    const listed = await commands.get('deal-list').handler({ rawInput: '999' })
    assert.match(listed.text, /还没有交易记录/)
    dispose()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
