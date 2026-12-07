import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  counterparty TEXT,
  item TEXT,
  amount REAL,
  currency TEXT,
  deal_time TEXT,
  quote_text TEXT,
  raw_excerpt TEXT,
  created_at TEXT,
  confidence REAL,
  signals TEXT
);
CREATE INDEX IF NOT EXISTS idx_deals_created_at ON deals (created_at);
`

const COLUMNS = 'id, counterparty, item, amount, currency, deal_time, quote_text, raw_excerpt, created_at, confidence, signals'

function escapeLike(value) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

function rowToDeal(row) {
  let signals = []
  if (row.signals) {
    try {
      const parsed = JSON.parse(row.signals)
      if (Array.isArray(parsed)) signals = parsed
    } catch {
      signals = String(row.signals).split(/[、,]/).filter(Boolean)
    }
  }
  return {
    id: Number(row.id),
    counterparty: row.counterparty ?? '未识别对方',
    item: row.item ?? '未命名交易',
    amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
    currency: row.currency ?? 'CNY',
    dealTime: row.deal_time ?? '',
    quoteText: row.quote_text ?? '',
    rawExcerpt: row.raw_excerpt ?? '',
    createdAt: row.created_at ?? '',
    confidence: Number(row.confidence ?? 0),
    signals,
  }
}

/** Local SQLite store backed by Node's built-in node:sqlite (DatabaseSync). */
export class DealStore {
  constructor(filePath) {
    this.filePath = filePath
    this.db = null
  }

  open() {
    if (!this.db) {
      if (this.filePath !== ':memory:') {
        mkdirSync(path.dirname(this.filePath), { recursive: true })
      }
      this.db = new DatabaseSync(this.filePath)
      this.db.exec(SCHEMA)
    }
    return this
  }

  insert(deal) {
    this.open()
    const statement = this.db.prepare(
      `INSERT INTO deals (counterparty, item, amount, currency, deal_time, quote_text, raw_excerpt, created_at, confidence, signals)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    const result = statement.run(
      String(deal.counterparty ?? '未识别对方'),
      String(deal.item ?? '未命名交易'),
      deal.amount === null || deal.amount === undefined ? null : Number(deal.amount),
      String(deal.currency ?? 'CNY'),
      String(deal.dealTime ?? ''),
      String(deal.quoteText ?? ''),
      String(deal.rawExcerpt ?? ''),
      String(deal.createdAt ?? new Date().toISOString()),
      Number(deal.confidence ?? 0),
      JSON.stringify(Array.isArray(deal.signals) ? deal.signals : []),
    )
    return Number(result.lastInsertRowid)
  }

  get(id) {
    this.open()
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM deals WHERE id = ?`).get(Number(id))
    return row ? rowToDeal(row) : null
  }

  all(limit = 100) {
    this.open()
    const rows = this.db.prepare(`SELECT ${COLUMNS} FROM deals ORDER BY id DESC LIMIT ?`).all(Number(limit))
    return rows.map(rowToDeal)
  }

  recent(limit = 10) {
    return this.all(limit)
  }

  search(keyword, limit = 20) {
    this.open()
    const needle = String(keyword ?? '').trim()
    if (!needle) return []
    const like = `%${escapeLike(needle)}%`
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM deals
         WHERE counterparty LIKE ? ESCAPE '\\'
            OR item LIKE ? ESCAPE '\\'
            OR raw_excerpt LIKE ? ESCAPE '\\'
            OR quote_text LIKE ? ESCAPE '\\'
            OR CAST(amount AS TEXT) LIKE ? ESCAPE '\\'
         ORDER BY id DESC
         LIMIT ?`,
      )
      .all(like, like, like, like, like, Number(limit))
    return rows.map(rowToDeal)
  }

  count() {
    this.open()
    const row = this.db.prepare('SELECT COUNT(*) AS total FROM deals').get()
    return Number(row?.total ?? 0)
  }

  close() {
    if (this.db) {
      this.db.close()
      this.db = null
    }
  }
}
