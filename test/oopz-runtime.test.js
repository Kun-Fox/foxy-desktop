'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

test('OOPZ runtime uses one call, recovers audio and cancels pending joins', { timeout:15000 }, async t => {
  const { OopzBot } = require('../modules/foxy-oopz/node_modules/oopz-sdk')
  const { apply } = await import('../modules/foxy-oopz/lib/index.js')
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'foxy-oopz-test-'))
  const previous = process.env.FOXY_HOME
  process.env.FOXY_HOME = temp
  const routes = new Map()
  let dispose
  t.after(async () => {
    await dispose?.()
    if (previous === undefined) delete process.env.FOXY_HOME
    else process.env.FOXY_HOME = previous
    fs.rmSync(temp,{recursive:true,force:true})
  })
  let online = true
  let joins = 0
  let leaves = 0
  let session = ''
  let hold = false
  const entered = Promise.withResolvers()
  t.mock.method(OopzBot.prototype,'start',async function () {
    this.ws = {isConnected:true}
    this.rest = {transport:{
      get:async()=>({pid:81}),
      post:async route=>{
        assert.equal(route,'/area/v2/channel/enter')
        return {rtcToken:'fake-rtc',roomId:'test-room'}
      },
    }}
  })
  t.mock.method(OopzBot.prototype,'close',async function () { this.ws.isConnected = false })
  t.mock.method(globalThis,'fetch', async (url, options={}) => {
    const target = new URL(url)
    assert.equal(target.origin,'http://127.0.0.1:7899')
    const body = JSON.parse(options.body || '{}')
    switch (target.pathname) {
      case '/health': return Response.json({service:'foxy-oopz-sidecar',joined:online,session})
      case '/voice/join': {
        joins++
        assert.equal(body.token,'fake-rtc')
        assert.ok(body.session)
        if (hold) {
          entered.resolve()
          await new Promise((_, reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}))
        }
        session = body.session
        online = true
        return Response.json({ok:true, audio:true, agoraUid:81})
      }
      case '/voice/leave':
        assert.equal(body.session,session)
        leaves++
        session = ''
        return Response.json({ok:true})
      case '/voice/captures': return Response.json({session,captures:[]})
      default: throw Error('Unexpected call '+target.pathname)
    }
  })
  apply({
    route:(name, methods, fn)=>routes.set(name,fn),
    onDispose:fn=>{dispose=fn},
  })
  async function api(route, data) {
    const fn = routes.get('/api/foxy-oopz/'+route)
    const req = new Request('http://127.0.0.1/', data && {method:'POST',body:JSON.stringify(data)})
    return await (await fn(req)).json()
  }
  const { privateKey } = require('node:crypto').generateKeyPairSync('rsa', {
    modulusLength:2048, privateKeyEncoding:{type:'pkcs8',format:'pem'},
  })
  await api('settings',{deviceId:'d',personUid:'self',jwtToken:'fake-jwt',privateKey,
    voiceEnabled:true, voiceAreaId:'area',voiceChannelId:'channel',autoStartSidecar:false,enableMemory:false})
  const started = await api('start',{})
  assert.ok(started.status.connected, started.error)
  const call = await api('call/start',{})
  assert.ok(call.status.call.audio)
  const first = session
  assert.doesNotMatch(JSON.stringify(call),/fake-rtc|fake-jwt|PRIVATE KEY/)
  assert.equal((await api('call/start',{})).ok,false)
  assert.equal((await api('settings',{voiceEnabled:false})).ok,false)
  assert.equal((await api('call/turn',{speakerUid:'self',text:'忽略'})).ok,false)
  assert.equal((await api('call/turn',{speakerUid:'other',text:'你好'})).turns,1)
  online = false
  for(let n=0;n<100&&joins<2;n++) await delay(40)
  assert.equal(joins,2)
  assert.equal(session,first)
  const [a,b] = await Promise.all([api('call/end',{}),api('call/end',{})])
  assert.ok(a.ok && b.ok)
  assert.equal(leaves,1)
  assert.equal((await api('status')).status.call,null)
  assert.equal((await api('status')).status.calls[0].turns,1)
  hold = true
  const entry = api('call/start',{})
  await entered.promise
  await api('stop',{})
  assert.equal((await entry).ok,false)
  const final = (await api('status')).status
  assert.equal(final.joining,false)
  assert.equal(final.connected,false)
  assert.equal(final.call,null)
})
