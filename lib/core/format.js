import { formatMoney } from './money.js'

function formatDateOf(iso) {
  const text = String(iso ?? '')
  return text.length >= 10 ? text.slice(0, 10) : text || '日期未知'
}

export function formatDealMemo(deal, id) {
  const lines = []
  if (id !== undefined && id !== null) lines.push(`已存档交易 #${id}`)
  lines.push(`对方：${deal.counterparty}`)
  lines.push(`事项：${deal.item}`)
  lines.push(`金额：${deal.amount === null || deal.amount === undefined ? '未识别（建议手工补充）' : formatMoney(deal.amount)}`)
  lines.push(`约定时间：${deal.dealTime || '未识别（原文未给出可解析日期）'}`)
  lines.push(`命中信号：${deal.signals?.length ? deal.signals.join('、') : '无'}`)
  lines.push(`置信度：${Number(deal.confidence ?? 0).toFixed(2)}`)
  lines.push(`关键句：${deal.quoteText || '—'}`)
  lines.push(`原始片段：${String(deal.rawExcerpt ?? '').replace(/\s+/g, ' ').slice(0, 300)}`)
  lines.push(`存档时间：${deal.createdAt}`)
  return lines.join('\n')
}

export function formatDealLine(deal) {
  const amount = deal.amount === null ? '金额未识别' : formatMoney(deal.amount)
  const when = deal.dealTime || '时间未识别'
  return `#${deal.id} · ${formatDateOf(deal.createdAt)} · ${deal.counterparty} · ${amount} · ${when} · ${deal.item}`
}

export function formatDealSearch(keyword, deals, limit = 20) {
  if (!deals.length) {
    return `没有找到与「${keyword}」相关的交易。换个关键词试试，或用 /deal-list 看最近记录。`
  }
  const lines = [`检索「${keyword}」命中 ${deals.length} 条（最多显示 ${limit} 条）`]
  for (const deal of deals) {
    lines.push(formatDealLine(deal))
    lines.push(`   关键句：${deal.quoteText || '—'}`)
  }
  return lines.join('\n')
}

export function formatDealRecent(deals) {
  if (!deals.length) {
    return '还没有交易记录。用 /deal-log 粘贴一段微信聊天即可开始。'
  }
  const lines = [`最近 ${deals.length} 条交易`]
  for (const deal of deals) {
    lines.push(formatDealLine(deal))
  }
  return lines.join('\n')
}

export { formatMoney }
