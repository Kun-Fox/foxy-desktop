'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { startHost } = require('../host/server')
const { createChatService } = require('../host/chat')
const appDir = path.resolve(__dirname, '..')

test('desktop integration', async t => {
  const originalFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (input, options) => {
    const url = new URL(input.url || input)
    if (url.hostname !== '127.0.0.1') throw new Error('Tests require a loopback URL')
    return originalFetch(input, options)
  })
  const dataDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'foxy-test-'))
  const requests = []
  const model = http.createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    const data = JSON.parse(body)
    requests.push({ ...data, url: req.url, auth: req.headers.authorization })
    if (data.messages.at(-1)?.content === '等我取消') {
      res.writeHead(200, { 'content-type':'application/json' })
      res.flushHeaders()
      return
    }
    const content = data.model === 'chat' ? '模拟回复' : JSON.stringify({ action: 'remember', memory: '模拟记忆', analysis: '模拟画面' })
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  await new Promise(resolve => model.listen(0, '127.0.0.1', resolve))
  const baseUrl = 'http://127.0.0.1:' + model.address().port + '/v1'
  let host
  t.after(async () => {
    await host?.dispose()
    await new Promise(resolve => model.close(resolve))
    fs.rmSync(dataDir, { recursive: true, force: true })
  })
  const start = () => startHost({ dataDir, appDir, log: () => {} })
  host = await start()
  async function api(route, body, status = 200) {
    const response = await fetch(host.url + 'api/foxy' + route, body && {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
    })
    const result = await response.json()
    assert.equal(response.status, status, route + ' ' + (result.error || ''))
    return result
  }
  await t.test('all six modules start and expose their own routes', async () => {
    for (const route of ['/status','-bili/status','-weibo/status','-oopz/status','-game/status','-memory/stats']) {
      assert.equal((await api(route)).ok, true, route)
    }
    assert.equal((await api('/settings')).settings.provider, 'local')
    assert.equal((await api('-oopz/settings')).settings.ttsProvider, 'windows-sapi')
    assert.equal((await fetch(host.url + 'modules/foxy/lib/index.js')).status, 404)
    assert.equal((await fetch(host.url, { headers: { origin: 'https://example.org' } })).status, 403)
  })
  await t.test('platform settings survive a POST and a fresh GET', async () => {
    for (const [name, field] of [['oopz', 'llmModel'], ['game', 'visionModel'], ['weibo', 'llmModel'], ['bili', 'llmModel']]) {
      const route = '-' + name + '/settings'
      await api(route, { [field]: 'roundtrip' })
      assert.equal((await api(route)).settings[field], 'roundtrip', name)
    }
  })
  await t.test('OOPZ keeps Azure keys local and preserves them across blank updates', async () => {
    const saved = await api('-oopz/settings',{ttsProvider:'azure',azureKey:'test-azure-secret',azurePitch:99})
    assert.equal(saved.settings.azureKeySet,true)
    assert.equal(saved.settings.azurePitch,50)
    assert.equal(JSON.stringify(saved).includes('test-azure-secret'),false)
    await api('-oopz/settings',{azureKey:'',azureRate:-4})
    const {settings} = await api('-oopz/status')
    assert.equal(settings.azureKey,'')
    assert.equal(settings.azureKeySet,true)
    assert.equal(settings.ttsProvider,'azure')
    await api('-oopz/settings',{clearSecrets:true,ttsProvider:'windows-sapi'})
    assert.equal((await api('-oopz/status')).settings.azureKeySet,false)
  })
  await t.test('disconnected OOPZ never reports success and login checks need no feed', async () => {
    assert.equal((await api('-oopz/start', {}, 409)).ok, false)
    assert.equal((await api('-oopz/status')).status.connected, false)
    for (const platform of ['bili', 'weibo']) {
      assert.equal((await api('-' + platform + '/account')).state, 'empty')
    }
  })
  await t.test('OOPZ account logout retains model settings and idle hangup is harmless', async () => {
    await api('-oopz/settings', { llmBaseUrl:baseUrl, llmApiKey:'fixture', jwtToken:'test-jwt', privateKey:'test-private',
      listenUserIds:'abc, def，xyz', triggerWords:'小狐 狐狸', maxCallMinutes:999 })
    await api('-oopz/settings', { llmBaseUrl:baseUrl + '/changed' }, 400)
    assert.equal((await api('-oopz/call/end', {})).alreadyLeft, true)
    await api('-oopz/logout', {})
    const {settings} = await api('-oopz/settings')
    assert.deepEqual(settings.listenUserIds, ['abc','def','xyz'])
    assert.deepEqual(settings.triggerWords, ['小狐','狐狸'])
    assert.equal(settings.maxCallMinutes,240)
    assert.equal(settings.llmApiKeySet,true)
    assert.equal(settings.llmApiKey,'')
    assert.equal(settings.jwtTokenSet,false)
    assert.equal(settings.privateKeySet,false)
    assert.equal((await api('-desktop/chat/state')).settings.apiKeyFrom, 'foxy-oopz')
    await api('-oopz/settings', { clearSecrets:true })
  })
  await t.test('manual observation is read-only, even with automatic input configured', async () => {
    const calls = []
    const game = http.createServer((req, res) => {
      calls.push(req.url)
      res.end(JSON.stringify({ player: { x:0,y:0 }, goal: { x:1,y:0 }, size:3 }))
    })
    await new Promise(resolve => game.listen(0, '127.0.0.1', resolve))
    try {
      const result = await api('-game/settings', { enabled:true, mode:'memory', autoPlay:true,
        memorySource:'test-http', memoryUrl:'http://127.0.0.1:' + game.address().port, visionApiKey:'fixture' })
      assert.equal(result.settings.visionApiKey, '')
      const next = await api('-game/settings', { ...result.settings, captureIntervalMs:2000 })
      assert.equal(next.settings.visionApiKeySet, true)
      const observed = await api('-game/observe', { force: true, watchOnly: false })
      assert.equal(observed.decision.action.type, 'key')
      assert.equal(observed.actionResult.skipped, true)
      await api('-game/settings', { autoPlay:false, enabled:false })
      await api('-game/action', { type:'key', key:'right' }, 403)
      assert.deepEqual(calls, ['/api/state'])
    } finally {
      await new Promise(resolve => game.close(resolve))
    }
  })
  await t.test('game refuses missing targets and maps cropped frames in client coordinates', async () => {
    const { captureWindow, mapRegionPoint } = await import('../modules/foxy-game/lib/capture.js')
    await assert.rejects(captureWindow({}), /选择游戏窗口/)
    await assert.rejects(captureWindow({windowHwnd:1,captureRegion:'0,0,abc,2,5'}), /格式/)
    const region = { x:120,y:30,w:400,h:240,totalWidth:800,totalHeight:600 }
    assert.deepEqual(mapRegionPoint(region,0.5,0.5), {x:0.4,y:0.25})
  })
  await t.test('stopping a running game discards a pending decision', { skip:process.platform !== 'win32' }, async () => {
    const requests = []
    let deliver
    const game = http.createServer((req,res) => {
      requests.push(req.url)
      deliver = () => res.end(JSON.stringify({ player:{x:0,y:0}, goal:{x:1,y:0}, size:3 }))
    })
    await new Promise(resolve => game.listen(0, '127.0.0.1', resolve))
    const wait = () => new Promise(resolve => setTimeout(resolve, 25))
    try {
      await api('-game/settings', { enabled:true, mode:'memory', autoPlay:true,
        memorySource:'test-http', memoryUrl:'http://127.0.0.1:' + game.address().port })
      assert.equal((await api('-game/start', {})).running,true)
      for (let n=0; n<100 && !deliver; n++) await wait()
      await api('-game/stop', {})
      assert.ok(deliver)
      deliver()
      let state
      for (let n=0; n<100; n++) {
        state = await api('-game/status')
        if (!state.busy) break
        await wait()
      }
      assert.equal(state.running,false)
      assert.equal(state.busy,false)
      assert.equal(state.lastDecision,null)
      assert.deepEqual(requests, ['/api/state'])
    } finally {
      await api('-game/settings', { enabled:false,autoPlay:false })
      game.closeAllConnections()
      await new Promise(resolve => game.close(resolve))
    }
  })
  await t.test('game dialogue uses a complete model endpoint and can be stopped without a late reply', async () => {
    await api('-game/settings',{visionModel:'chat',visionBaseUrl:baseUrl+'/chat/completions',visionApiKey:'fixture',voiceEnabled:false})
    await api('-game/settings',{voiceEnabled:true,pttKey:'F12'},400)
    const before = requests.length
    const pending = api('-game/say',{text:'等我取消'},500)
    for(let n=0; n<100 && requests.length===before; n++) await new Promise(resolve=>setTimeout(resolve,15))
    assert.equal(requests.at(-1).url,'/v1/chat/completions')
    await api('-game/stop',{})
    assert.match((await pending).error,/已停止/)
    const status = await api('-game/status')
    assert.ok(!status.logs.some(item=>item.kind==='say'))
    requests.splice(before)
  })
  await t.test('failed send does not enter history or memory', async () => {
    await api('-desktop/chat/send', { text: '未发送' }, 400)
    assert.equal((await api('-desktop/chat/state')).messages.length, 0)
    assert.equal((await api('-memory/list')).total, 0)
  })
  await t.test('persona, memory, restart and clear', async () => {
    fs.writeFileSync(path.join(dataDir, 'foxy/presets/custom.yaml'), 'persona: |\n  自定义人设\n')
    await api('/settings', { presetId: 'custom', promptSuffix: '附加内容' })
    await api('-desktop/chat/settings', { baseUrl, model: 'chat', apiKey: 'fixture' })
    await api('-desktop/chat/settings', { baseUrl: 'https://example.org' }, 400)
    const reply = await api('-desktop/chat/send', { text: '第一轮' })
    assert.equal(reply.messages[1].content, '模拟回复')
    assert.match(requests[0].messages[0].content, /自定义人设.*附加内容/s)
    assert.doesNotMatch(requests[0].messages[0].content, /第一轮|未发送/)
    assert.equal((await api('-memory/list')).total, 2)
    await host.dispose()
    host = await start()
    assert.equal((await api('-desktop/chat/state')).messages.length, 2)
    await api('-desktop/chat/clear', {})
    await api('-desktop/chat/send', { text: '第二轮' })
    assert.match(requests[1].messages[0].content, /第一轮/)
    assert.equal(requests[1].messages.length, 2)
    assert.equal((await api('-memory/list')).total, 4)
  })
  await t.test('OOPZ and games share complete multiline and ChatLuna role presets', async () => {
    const {readPersona} = await import('../modules/foxy-oopz/lib/index.js')
    const {loadPersona} = await import('../modules/foxy-game/lib/persona.js')
    const roleDir = path.join(dataDir,'foxy/presets')
    fs.writeFileSync(path.join(roleDir,'many.yaml'), '\uFEFFpersona: |-\n  第一行\n  第二行\nname: 角色')
    fs.writeFileSync(path.join(roleDir,'luna.yml'), 'system: |\n  # 基本设定\n  角色内容\n  # 工具\n  隐藏说明')
    for (const read of [id=>readPersona({memoryPresetId:id}), id=>loadPersona({personaPresetId:id})]) {
      assert.equal(await read('many'), '第一行\n第二行')
      assert.match(await read('luna'), /角色内容/)
      assert.doesNotMatch(await read('luna'), /隐藏说明/)
    }
  })
  await t.test('sessions preserve history independently across restart and cancellation', async () => {
    const created = await api('-desktop/chat/session', {create:true})
    assert.equal(created.messages.length,0)
    assert.notEqual(created.activeId,'default')
    const pending = api('-desktop/chat/send', {text:'等我取消'},409)
    for (let i=0; i<100 && requests.at(-1)?.messages.at(-1)?.content !== '等我取消'; i++) {
      await new Promise(resolve => setTimeout(resolve,10))
    }
    await api('-desktop/chat/session', {id:'default'},409)
    await api('-desktop/chat/cancel',{})
    assert.match((await pending).error,/停止生成/)
    assert.equal((await api('-desktop/chat/state')).messages.length,0)
    assert.equal((await api('-memory/list')).total,4)
    const next = await api('-desktop/chat/send',{text:'另一轮对话'})
    assert.equal(next.sessions.find(s=>s.id===created.activeId).title,'另一轮对话')
    assert.equal(requests.at(-1).messages.length,2)
    await host.dispose()
    host = await start()
    const restored = await api('-desktop/chat/state')
    assert.equal(restored.activeId,created.activeId)
    assert.equal(restored.messages[0].content,'另一轮对话')
    const original = await api('-desktop/chat/session', {id:'default'})
    assert.equal(original.messages[0].content,'第二轮')
    await api('-desktop/chat/session',{id:'../invalid'},404)
  })
  await t.test('platform model requests use direct API without platform actions', async () => {
    const before = requests.length
    const settings = { llmApiKey: 'fixture', llmBaseUrl: baseUrl, llmModel: 'platform' }
    const bili = await import('../modules/foxy-bili/lib/judge.js')
    const weibo = await import('../modules/foxy-weibo/lib/judge.js')
    const oopz = await import('../modules/foxy-oopz/lib/llm.js')
    const game = await import('../modules/foxy-game/lib/vision.js')
    assert.equal((await bili.judgeVideo({}, settings, { item: {}, summary: '视频' })).action, 'remember')
    assert.equal(await weibo.summarizePostMemory(settings, { text: '微博' }), '模拟记忆')
    assert.match(await oopz.chat(settings, [{ role: 'user', content: '测试' }]), /模拟记忆/)
    assert.equal((await game.analyzeFrame({ settings: { visionApiKey: 'fixture', visionBaseUrl: baseUrl }, imageBase64: 'AA==' })).analysis, '模拟画面')
    assert.equal(requests.length - before, 4)
    for (const request of requests) {
      assert.equal(request.url, '/v1/chat/completions')
      assert.equal(request.auth, 'Bearer fixture')
    }
  })
  await t.test('fallback key stays paired with its own endpoint', () => {
    const dir = path.join(dataDir, 'fallback')
    for (const [name, settings] of Object.entries({
      'foxy-bili': { llmBaseUrl: 'https://example.org', llmModel: 'wrong' },
      'foxy-weibo': { llmBaseUrl: baseUrl, llmModel: 'right', llmApiKey: 'fixture' }
    })) {
      fs.mkdirSync(path.join(dir, name), { recursive: true })
      fs.writeFileSync(path.join(dir, name, 'settings.json'), JSON.stringify(settings))
    }
    const chat = createChatService({ dataDir: dir, appDir, ctx: {}, log: () => {} })
    assert.deepEqual(chat.publicSettings(), { baseUrl, model: 'right', hasApiKey: true, apiKeyFrom: 'foxy-weibo' })
  })
})

