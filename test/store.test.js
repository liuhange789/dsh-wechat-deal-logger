import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DealStore } from '../src/core/store.js'

const sample = (overrides = {}) => ({
  counterparty: '张总',
  item: '岩板一批',
  amount: 32000,
  currency: 'CNY',
  dealTime: '2026-12-08',
  quoteText: '这款岩板报价3.2万，包邮',
  rawExcerpt: '张总：这款岩板报价3.2万，包邮',
  createdAt: '2026-12-07T10:00:00.000Z',
  confidence: 0.95,
  signals: ['报价', '包邮'],
  ...overrides,
})

test('SQLite insert, get and count on an in-memory database', () => {
  const store = new DealStore(':memory:').open()
  try {
    const id = store.insert(sample())
    assert.equal(id, 1)
    assert.equal(store.count(), 1)
    const deal = store.get(id)
    assert.equal(deal.counterparty, '张总')
    assert.equal(deal.amount, 32000)
    assert.equal(deal.dealTime, '2026-12-08')
    assert.deepEqual(deal.signals, ['报价', '包邮'])
  } finally {
    store.close()
  }
})

test('deal-find style search matches counterparty, item, raw text and amount', () => {
  const store = new DealStore(':memory:').open()
  try {
    store.insert(sample())
    store.insert(sample({
      counterparty: '李经理',
      item: '灯具采购',
      amount: 1200,
      quoteText: '灯具1200块',
      rawExcerpt: '李经理：灯具1200块，包邮',
      signals: ['包邮'],
    }))
    assert.equal(store.search('张总').length, 1)
    assert.equal(store.search('灯具').length, 1)
    assert.equal(store.search('岩板').length, 1)
    assert.equal(store.search('1200').length, 1)
    assert.equal(store.search('包邮').length, 2)
    assert.equal(store.search('不存在').length, 0)
  } finally {
    store.close()
  }
})

test('search escapes LIKE wildcards instead of matching everything', () => {
  const store = new DealStore(':memory:').open()
  try {
    store.insert(sample())
    assert.equal(store.search('%').length, 0)
    assert.equal(store.search('_').length, 0)
  } finally {
    store.close()
  }
})

test('recent returns newest first and respects the limit', () => {
  const store = new DealStore(':memory:').open()
  try {
    store.insert(sample({ counterparty: '甲' }))
    store.insert(sample({ counterparty: '乙' }))
    store.insert(sample({ counterparty: '丙' }))
    const recent = store.recent(2)
    assert.equal(recent.length, 2)
    assert.equal(recent[0].counterparty, '丙')
    assert.equal(recent[1].counterparty, '乙')
  } finally {
    store.close()
  }
})

test('database file persists under the configured data directory', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'deal-logger-store-'))
  const file = path.join(dir, 'deals.sqlite')
  try {
    const first = new DealStore(file).open()
    first.insert(sample())
    first.close()

    const second = new DealStore(file).open()
    try {
      assert.equal(second.count(), 1)
      assert.equal(second.search('岩板').length, 1)
    } finally {
      second.close()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
