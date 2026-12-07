import path from 'node:path'
import { formatDealMemo, formatDealRecent, formatDealSearch } from '../core/format.js'
import { parseDeal } from '../core/parser.js'
import { resolveDataDir } from '../core/paths.js'
import { DealStore } from '../core/store.js'

export const name = 'dsh-wechat-deal-logger'
export const inject = ['tools', 'commands']

const PLUGIN_NAME = 'dsh-wechat-deal-logger'

const LOG_USAGE = [
  '用法：/deal-log <粘贴的微信聊天片段>',
  '',
  '示例：',
  '/deal-log 对方: 张总',
  '张总：这款报价3.2万，包邮',
  '我：可以，就这么定，明天发货',
  '',
  '说明：只整理你主动粘贴的内容，不读取微信数据库、不登录微信。',
].join('\n')

const FIND_USAGE = '用法：/deal-find <关键词>\n会在对方、事项、原始片段和金额中模糊检索，最多返回 20 条。'

function tool(ctx, definition) {
  return ctx.tools.register({
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args, exec) {
      return definition.execute(args ?? {}, exec)
    },
  })
}

function command(ctx, definition) {
  if (!ctx.commands || typeof ctx.commands.register !== 'function') return () => {}
  return ctx.commands.register({
    name: definition.name,
    description: definition.description,
    input: definition.input ? { hint: definition.input } : undefined,
    async handler(invocation) {
      try {
        const text = await definition.handler(String(invocation?.rawInput ?? ''), invocation)
        return { kind: 'success', text }
      } catch (error) {
        return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
      }
    },
  })
}

export function apply(ctx, config = {}) {
  const dataDir = resolveDataDir(PLUGIN_NAME, config.dataDir)
  const store = new DealStore(path.join(dataDir, 'deals.sqlite'))
  let openError = null
  try {
    store.open()
  } catch (error) {
    openError = error
    ctx.log?.('error', `wechat-deal-logger 打开 SQLite 失败：${error.message}`)
  }
  const disposers = []

  const ensureStore = () => {
    if (openError) {
      throw new Error(`本地数据库不可用：${openError.message}。请确认 Node 版本 >= 22.5（需要内置 node:sqlite）。`)
    }
    return store
  }

  const logDeal = (rawInput, overrides = {}) => {
    const text = String(rawInput ?? '')
    if (!text.trim()) return LOG_USAGE
    const deal = parseDeal(text)
    const counterparty = String(overrides.counterparty ?? '').trim()
    if (counterparty) deal.counterparty = Array.from(counterparty).slice(0, 20).join('')
    const id = ensureStore().insert(deal)
    return formatDealMemo(deal, id)
  }

  const findDeals = (keyword) => {
    const needle = String(keyword ?? '').trim()
    if (!needle) return FIND_USAGE
    const deals = ensureStore().search(needle, 20)
    return formatDealSearch(needle, deals, 20)
  }

  const listDeals = (rawInput) => {
    const text = String(rawInput ?? '').trim()
    let limit = 10
    if (text) {
      const parsed = Number.parseInt(text, 10)
      if (Number.isFinite(parsed) && parsed > 0) limit = Math.min(parsed, 100)
    }
    return formatDealRecent(ensureStore().recent(limit))
  }

  disposers.push(command(ctx, {
    name: 'deal-log',
    description: '粘贴微信聊天片段，整理成结构化交易备忘并存入本地 SQLite',
    input: '<粘贴文本>（支持多行，首行可用「对方: 张总」）',
    handler: (rawInput) => logDeal(rawInput),
  }))

  disposers.push(command(ctx, {
    name: 'deal-find',
    description: '按关键词检索已存档的交易备忘',
    input: '<关键词>',
    handler: (rawInput) => findDeals(rawInput),
  }))

  disposers.push(command(ctx, {
    name: 'deal-list',
    description: '查看最近的交易备忘',
    input: '[条数]',
    handler: (rawInput) => listDeals(rawInput),
  }))

  if (ctx.tools && typeof ctx.tools.register === 'function') {
    disposers.push(tool(ctx, {
      name: 'wechat_deal_log',
      description: '把用户主动粘贴的微信聊天片段整理成结构化交易备忘，存入本地 SQLite。只处理传入文本，不读取微信数据库、不登录微信。金额可能是 null，表示原文没有可识别金额。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', description: '用户粘贴的微信聊天原文，可多行；首行可用「对方: 张总」标注' },
          counterparty: { type: 'string', description: '可选，覆盖自动识别的对方称呼' },
        },
        required: ['text'],
      },
      async execute(args) {
        return logDeal(String(args.text ?? ''), { counterparty: args.counterparty })
      },
    }))

    disposers.push(tool(ctx, {
      name: 'deal_find',
      description: '在已存档的微信交易备忘中按关键词模糊检索，匹配对方、事项、原始片段、关键句和金额。返回最多 20 条。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          keyword: { type: 'string', description: '搜索关键词，如对方称呼、商品名或金额' },
          limit: { type: 'number', description: '返回条数上限，默认 20，最大 20' },
        },
        required: ['keyword'],
      },
      async execute(args) {
        const needle = String(args.keyword ?? '').trim()
        if (!needle) return FIND_USAGE
        const limit = Math.max(1, Math.min(Number(args.limit) || 20, 20))
        return formatDealSearch(needle, ensureStore().search(needle, limit), limit)
      },
    }))
  }

  return () => {
    for (const dispose of disposers) {
      try {
        dispose?.()
      } catch {
        // Disposal is best effort.
      }
    }
    try {
      store.close()
    } catch {
      // Closing is best effort.
    }
  }
}
