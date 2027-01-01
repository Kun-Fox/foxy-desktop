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
  let speaking = []
  const packets = []
  const plays = []
  const stops = []
  let messages = []
  let transcript = ''
  t.mock.method(require('../host/speech.js'),'recognizeWindows',async()=>({text:transcript}))
  const waitFor = async predicate=>{
    for(let i=0;i<100;i++){ if(predicate())return; await delay(40) }
    assert.fail('timed out waiting for voice activity')
  }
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
    if (target.hostname === 'eastasia.tts.speech.microsoft.com') {
      const data = Buffer.alloc(100)
      data.write('RIFF'); data.write('WAVE',8)
      return new Response(data)
    }
    assert.equal(target.origin,'http://127.0.0.1:7899')
    const body = JSON.parse(options.body || '{}')
    switch (target.pathname) {
      case '/health': return Response.json({service:'foxy-oopz-sidecar',joined:online,session,debug:{capture:{speaking}}})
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
      case '/voice/captures': return Response.json({session,captures:packets.splice(0)})
      case '/voice/captures/ack': return Response.json({ok:true})
      case '/chat/completions':
        messages = body.messages
        return Response.json({choices:[{message:{content:'回答'+(plays.length+1)}}]})
      case '/voice/play':
        assert.equal(body.session,session)
        assert.ok(body.playId && fs.existsSync(body.file))
        plays.push(body.playId)
        return Response.json({ok:true,duration:plays.length===1?15:0.02})
      case '/voice/stop':
        stops.push(body.playId)
        return Response.json({ok:true})
      default: throw Error('Unexpected call '+target.pathname)
    }
  })
  const saved = [], recalls = []
  apply({
    get:name=>name==='foxyMemory' ? {
      record:async entry=>saved.push(entry),
      context:async input=>{recalls.push(input);return '上次约好去公园'},
    } : null,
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
    llmApiKey:'fixture',llmBaseUrl:'http://127.0.0.1:7899',ttsProvider:'azure',azureKey:'fixture',
    sttProvider:'windows',speakerNames:'123=小明',muteUserIds:['321'],
    voiceEnabled:true, voiceAreaId:'area',voiceChannelId:'channel',autoStartSidecar:false,enableMemory:true,recallMemory:true})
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
  const wav = require('node:child_process').spawnSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','anullsrc=r=16000:cl=mono','-t','0.5','-f','wav','pipe:1'],{windowsHide:true})
  if (wav.status===0) {
    const data = wav.stdout.toString('base64')
    transcript='福克西，明天呢'
    packets.push({id:1,uid:'123',data,mime:'audio/wav'})
    await waitFor(()=>plays.length===1)
    assert.match(messages.at(-1).content,/小明/)
    assert.equal(recalls[0].conversationId,'oopz:oopz_voice:area:channel')
    assert.match(JSON.stringify(messages),/上次约好去公园/)
    speaking=['321','456']
    await delay(480)
    assert.equal(stops.length,0)
    speaking=['123']
    await waitFor(()=>stops.length>0)
    assert.deepEqual(stops,plays)
    speaking=[]
    transcript='换个问题'
    packets.push({id:2,uid:'123',data,mime:'audio/wav'})
    await waitFor(()=>plays.length===2)
    await delay(120)
    const dialog=(await api('status')).status.call.turns
    assert.equal(dialog.at(-1).text,'回答2')
    assert.ok(!dialog.some(entry=>entry.text==='回答1'))
    const trace=(await api('monitor')).rows
    assert.ok(trace.some(x=>x.text==='福克西，明天呢' && x.state==='命中唤醒词'))
    assert.ok(trace.some(x=>x.text==='回答1' && x.state==='已打断'))
    assert.ok(trace.some(x=>x.text==='回答2' && x.state==='播报结束'))
    transcript=''
    packets.push({id:3,uid:'123',data,mime:'audio/wav'})
    await delay(900)
    const silent=(await api('monitor')).rows[0]
    assert.equal(silent.state,'未识别出文字')
    assert.ok(silent.replay)
    assert.ok(!JSON.stringify(silent).includes(data))
    assert.ok(trace.filter(row=>row.kind==='out').every(row=>!row.replay))
    const getClip=()=>routes.get('/api/foxy-oopz/monitor/replay')(new Request('http://127.0.0.1/?key='+silent.replay))
    const clip=await getClip()
    assert.equal(clip.headers.get('cache-control'),'no-store')
    assert.deepEqual(Buffer.from(await clip.arrayBuffer()),wav.stdout)
    assert.equal((await api('monitor',{})).rows.length,0)
    assert.equal((await getClip()).status,404)
    assert.equal((await api('status')).status.call.turns.length,dialog.length)
  }
  const [a,b] = await Promise.all([api('call/end',{}),api('call/end',{})])
  assert.ok(a.ok && b.ok)
  assert.equal(leaves,1)
  assert.equal(saved.length,1)
  assert.equal(saved[0].platform,'oopz')
  assert.equal(saved[0].sourceLabel,'OOPZ 语音')
  assert.equal(saved[0].conversationId,'oopz:oopz_voice:area:channel')
  assert.equal(saved[0].channelId,'channel')
  assert.equal((await api('status')).status.call,null)
  assert.equal((await api('status')).status.calls[0].turns,wav.status===0?4:1)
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
