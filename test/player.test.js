'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname,'../modules/foxy-oopz')
const edge = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
test('Agora buffers retain the attack after a slow publish, input retains quiet pre-roll', {
  skip:!fs.existsSync(edge),timeout:25000
}, async t=>{
  const { chromium } = require(path.join(root,'node_modules/playwright-core'))
  const browser = await chromium.launch({executablePath:edge,headless:true,args:['--mute-audio','--autoplay-policy=no-user-gesture-required']})
  t.after(()=>browser.close())
  const page = await browser.newPage()
  await page.route('**/*',route=>{
    const url = new URL(route.request().url())
    if (url.origin !== 'http://127.0.0.1') return route.abort()
    if (url.pathname === '/') return route.fulfill({contentType:'text/html',path:path.join(root,'sidecar/agora_player.html')})
    if (url.pathname === '/agora.js') return route.fulfill({contentType:'application/javascript',path:path.join(root,'node_modules/agora-rtc-sdk-ng/AgoraRTC_N-production.js')})
    return route.abort()
  })
  await page.goto('http://127.0.0.1/')
  const r = await page.evaluate(async()=>{
    await loadAgoraSdk()
    const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms))
    const sampleRate = 48000
    const wav = bytesToBase64(encodeWav([new Float32Array(12000).fill(0.5)],sampleRate))
    const decoded = await decodeBase64ToAudioBuffer(wav)
    const lead = decoded.getChannelData(0).findIndex(x=>x>0.3)/decoded.sampleRate
    let elapsed, state
    client = {publish:async ([track])=>{
      await wait(600)
      elapsed = track.getCurrentTime()
      state = track.currentState
    },unpublish:async()=>{}}
    const result = await window.agoraPlayLocal(wav,'audio/wav')
    await wait(150)
    const playing = window.agoraGetStatus()
    await window.agoraStopAudio()
    let receive, capture
    window.fetch = async (url,options)=>{capture=JSON.parse(options.body);return new Response('{}')}
    startRemoteCapture({uid:42,audioTrack:{play:async()=>{},setAudioFrameCallback:fn=>{receive=fn}}})
    const frames = (num,level)=>{for(let i=0;i<num;i++) receive({sampleRate,getChannelData:()=>new Float32Array(960).fill(level)})}
    frames(36,0.002)
    frames(20,0.1)
    const active = window.agoraCaptureStatus().speaking
    frames(45,0)
    const quiet = window.agoraCaptureStatus().speaking
    const first = capture
    capture = null
    window.agoraSetCaptureConfig({threshold:0.003,minSpeechMs:200,silenceMs:300})
    frames(15,0.002)
    frames(11,0.004)
    await wait(420)
    const short = capture && (atob(capture.data).length-44)/2
    await stopRemoteCapture(42)
    capture = first
    return {short,lead,elapsed,state,result,active,quiet,playing:playing.state, samples:(atob(capture.data).length-44)/2}
  })
  assert.equal(r.result.ok,true,r.result.error)
  assert.ok(Math.abs(r.lead-0.45)<0.002)
  assert.ok(Math.abs(r.result.duration-0.86)<0.005)
  assert.equal(r.elapsed,0)
  assert.notEqual(r.state,'playing')
  assert.equal(r.playing,'playing')
  assert.deepEqual(r.active,['42'])
  assert.deepEqual(r.quiet,[])
  assert.equal(r.short, (11+11)*960)
  assert.equal(r.samples, (11+20+45)*960)
})
