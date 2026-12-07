import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { apply, name, inject } from '../src/index.js'

function mockCtx() {
  const commands = new Map()
  const tools = new Map()
  return {
    commands,
    tools,
    log() {},
    commandsApi: {
      register(definition) {
        commands.set(definition.name, definition)
        return () => commands.delete(definition.name)
      },
    },
    toolsApi: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
  }
}

async function withPlugin(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'deal-logger-host-'))
  const state = mockCtx()
  const ctx = { ...state, commands: state.commandsApi, tools: state.toolsApi }
  const dispose = apply(ctx, { dataDir: dir })
  try {
    await fn({ state, dir })
  } finally {
    dispose()
    await rm(dir, { recursive: true, force: true })
  }
}

test('plugin exposes the DSH contract', () => {
  assert.equal(name, 'dsh-wechat-deal-logger')
  assert.deepEqual([...inject], ['tools', 'commands'])
})

test('apply registers commands and tools, and dispose cleans up', async () => {
  await withPlugin(async ({ state, dir }) => {
    assert.ok(state.commands.has('deal-log'))
    assert.ok(state.commands.has('deal-find'))
    assert.ok(state.commands.has('deal-list'))
    assert.ok(state.tools.has('wechat_deal_log'))
    assert.ok(state.tools.has('deal_find'))
    assert.ok(existsSync(path.join(dir, 'deals.sqlite')))
  })
})

test('/deal-log stores a structured memo and /deal-find finds it', async () => {
  await withPlugin(async ({ state }) => {
    const logged = await state.commands.get('deal-log').handler({
      rawInput: '对方: 张总\n张总：这款岩板报价3.2万，包邮\n我：可以，就这么定，12月8日发货',
    })
    assert.equal(logged.kind, 'success')
    assert.match(logged.text, /已存档交易 #1/)
    assert.match(logged.text, /对方：张总/)
    assert.match(logged.text, /金额：3\.2万元/)
    assert.match(logged.text, /约定时间：\d{4}-\d{2}-\d{2}/)
    assert.match(logged.text, /命中信号：.*报价/)

    const found = await state.commands.get('deal-find').handler({ rawInput: '张总' })
    assert.equal(found.kind, 'success')
    assert.match(found.text, /命中 1 条/)
    assert.match(found.text, /3\.2万元/)

    const byItem = await state.commands.get('deal-find').handler({ rawInput: '岩板' })
    assert.match(byItem.text, /命中 1 条/)

    const byAmount = await state.commands.get('deal-find').handler({ rawInput: '32000' })
    assert.match(byAmount.text, /命中 1 条/)

    const missing = await state.commands.get('deal-find').handler({ rawInput: '不存在的关键词' })
    assert.match(missing.text, /没有找到/)
  })
})

test('/deal-list returns recent deals with an optional limit', async () => {
  await withPlugin(async ({ state }) => {
    for (const text of [
      '张总：岩板报价3.2万',
      '李经理：灯具1200块，包邮',
      '王工：尾款5000元，月底结',
    ]) {
      const result = await state.commands.get('deal-log').handler({ rawInput: text })
      assert.equal(result.kind, 'success')
    }

    const all = await state.commands.get('deal-list').handler({ rawInput: '' })
    assert.match(all.text, /最近 3 条交易/)
    assert.match(all.text, /王工/)
    assert.ok(all.text.indexOf('王工') < all.text.indexOf('李经理'))

    const limited = await state.commands.get('deal-list').handler({ rawInput: '2' })
    assert.match(limited.text, /最近 2 条交易/)
    assert.doesNotMatch(limited.text, /张总/)
  })
})

test('tools wechat_deal_log and deal_find execute against the real database', async () => {
  await withPlugin(async ({ state }) => {
    const saved = await state.tools.get('wechat_deal_log').execute({
      text: '客户李经理：这批货多少钱？3.2万可以，明天发货',
      counterparty: '',
    }, {})
    assert.match(saved, /已存档交易 #1/)
    assert.match(saved, /对方：李经理/)
    assert.match(saved, /金额：3\.2万元/)

    const found = await state.tools.get('deal_find').execute({ keyword: '李经理' }, {})
    assert.match(found, /命中 1 条/)

    const limited = await state.tools.get('deal_find').execute({ keyword: '李经理', limit: 0 }, {})
    assert.match(limited, /命中 1 条/)

    const overridden = await state.tools.get('wechat_deal_log').execute({
      text: '报价8000元',
      counterparty: '王工',
    }, {})
    assert.match(overridden, /对方：王工/)
  })
})

test('empty inputs return usage text instead of writing rows', async () => {
  await withPlugin(async ({ state }) => {
    const log = await state.commands.get('deal-log').handler({ rawInput: '   ' })
    assert.equal(log.kind, 'success')
    assert.match(log.text, /\/deal-log/)

    const find = await state.commands.get('deal-find').handler({ rawInput: '' })
    assert.match(find.text, /\/deal-find/)

    const list = await state.commands.get('deal-list').handler({ rawInput: '' })
    assert.match(list.text, /还没有交易记录/)

    const toolFind = await state.tools.get('deal_find').execute({ keyword: '' }, {})
    assert.match(toolFind, /\/deal-find/)
  })
})
