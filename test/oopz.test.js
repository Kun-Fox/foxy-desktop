'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const path = require('node:path')

test('OOPZ maps account IDs to Agora IDs and fails closed for unresolved muted users', async () => {
  const { resolveSpeakers } = await import('../modules/foxy-oopz/lib/speakers.js')
  const transport = { post:async () => ({data:[{uid:'abc',pid:123},{uid:'muted',personId:124}]}) }
  const settings = {listenMode:'allow',listenUserIds:['abc','125','muted'],muteUserIds:['muted']}
  const filter = await resolveSpeakers(transport,settings)
  assert.equal(filter.warning,'')
  assert.equal(filter.accepts('123','123'),false)
  assert.equal(filter.accepts('123','456'),true)
  assert.equal(filter.accepts('124'),false)
  assert.equal(filter.accepts('125'),true)
  assert.equal(filter.accepts('555'),false)
  const blocked = await resolveSpeakers(transport,{...settings,muteUserIds:['unknown']})
  assert.match(blocked.warning,/暂停/)
  assert.equal(blocked.accepts('123'),false)
})

test('OOPZ join forwards audio credentials only to the configured voice service', async () => {
  const { join } = await import('../modules/foxy-oopz/lib/voice.js')
  let sent
  const mock = http.createServer(async (req,res) => {
    let input = ''
    for await (const chunk of req) input += chunk
    sent = JSON.parse(input)
    res.end(JSON.stringify({ok:true,audio:true,secret:'must-not-return'}))
  })
  await new Promise(resolve => mock.listen(0,'127.0.0.1',resolve))
  try {
    const transport = {get:async()=>({pid:123}),post:async()=>({rtcToken:'fixture-token',roomId:'room',extra:'private'})}
    const ctx = {foxyOopz:{bot:{rest:{transport}}}}
    const config = {voiceAreaId:'area',voiceChannelId:'channel',sidecarUrl:'http://127.0.0.1:'+mock.address().port}
    const result = await join(ctx,config)
    assert.equal(sent.token,'fixture-token')
    assert.equal(result.audio,true)
    assert.doesNotMatch(JSON.stringify(result),/fixture-token|must-not-return|private/)
    await assert.rejects(join(ctx,{...config,voiceChannelId:''}),/选择/)
  } finally {
    await new Promise(resolve=>mock.close(resolve))
  }
})

test('isolated voice service serves its SDK and rejects audio while disconnected', {timeout:12000}, async () => {
  const child = spawn(process.execPath,[path.resolve(__dirname,'../modules/foxy-oopz/sidecar/server.mjs')],
    {env:{...process.env,PORT:'0'},windowsHide:true,stdio:['ignore','pipe','pipe']})
  const exited = once(child,'exit')
  try {
    const [chunk] = await Promise.race([once(child.stdout,'data'),exited])
    const url = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    assert.ok(url)
    const health = await fetch(url+'/health').then(r=>r.json())
    assert.equal(health.joined,false)
    assert.equal(health.browser,false)
    const sdk = await fetch(url+'/agora.js')
    assert.ok(sdk.ok)
    assert.ok((await sdk.arrayBuffer()).byteLength > 10000)
    const disconnected = await fetch(url+'/voice/capture',{method:'POST',body:'{}'})
    assert.equal((await disconnected.json()).skipped,'no-call')
    const denied = await fetch(url+'/voice/leave',{method:'POST',headers:{Origin:'https://example.invalid'}})
    assert.equal(denied.status,403)
  } finally {
    child.kill()
    await exited
  }
})
