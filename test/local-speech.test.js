'use strict'
const assert=require('node:assert/strict')
const test=require('node:test')
const fs=require('node:fs')
const path=require('node:path')
const local=require('../host/local-speech')
const speech=require('../host/speech')

test('unknown, weak and ambiguous voiceprints stay unlabelled',()=>{
  const a={name:'A',vector:[1,0]},b={name:'B',vector:[0,1]}
  assert.equal(local.match([1,0],[a,b]),'A')
  assert.equal(local.match([0.71,0.70],[a,b]),'')
  assert.equal(local.match([0.4,0.3],[a,b]),'')
  assert.equal(local.match(undefined,[a]),'')
  assert.equal(local.match([1,0],[]),'')
})

test('enrollment needs consent, matching defaults off in both modules',async()=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'foxy-profile-'))
  try {
    await assert.rejects(local.manage(dir,dir,'python',{op:'enroll',name:'A',pcm:'AA=='}),/授权/)
    assert.deepEqual(fs.readdirSync(dir),[])
    for(const id of ['game','oopz']){
      const s=await import('../modules/foxy-'+id+'/lib/settings.js')
      assert.equal(s.normalizeSettings({}).voiceprintEnabled,false)
      assert.equal(s.normalizeSettings({voiceprintEnabled:true}).voiceprintEnabled,true)
    }
  } finally { fs.rmdirSync(dir) }
})

test('configured local models work for OOPZ and game without FFmpeg or microphone',{
  skip:!process.env.FOXY_TEST_MODELS
},async t=>{
  const dir=process.env.FOXY_TEST_MODELS
  const cfg={sttProvider:'sensevoice',sttModelDir:dir,ffmpegPath:'unavailable'}
  const {transcribe,captureLevel}=await import('../modules/foxy-oopz/lib/voice.js')
  const {GameVoice}=await import('../modules/foxy-game/lib/voice.js')
  const previous=process.env.FOXY_HOME
  process.env.FOXY_HOME=dir
  t.after(()=>{if(previous===undefined)delete process.env.FOXY_HOME;else process.env.FOXY_HOME=previous})
  const game=new GameVoice()
  game.settings=cfg
  t.after(local.dispose)
  assert.deepEqual(local.workerPids(),[])
  const call=new AbortController()
  await speech.warm(cfg,call.signal)
  const [pid]=local.workerPids()
  assert.ok(pid)
  game.prepareSpeech()
  assert.deepEqual(local.workerPids(),[pid])
  const wav=Buffer.alloc(64044)
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22)
  wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28)
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(64000,40)
  const result=await transcribe({},cfg,wav,'audio/wav')
  assert.equal(captureLevel(wav),'2.00 秒 · 静音')
  assert.equal(result.vad,true)
  if (fs.existsSync(path.join(dir,'qwen3'))) {
    const other=new AbortController()
    const q={...cfg,sttProvider:'qwen3'}
    const {normalizeSettings}=await import('../modules/foxy-oopz/lib/settings.js')
    assert.equal(normalizeSettings(q).sttProvider,'qwen3')
    await speech.warm(q,other.signal)
    assert.equal(local.workerPids().length,2)
    const silent=await transcribe({},q,wav,'audio/wav')
    assert.equal(silent.provider,'Qwen3-ASR')
    assert.equal(silent.text,'')
    other.abort()
    assert.deepEqual(local.workerPids(),[pid])
  }
  assert.equal(result.text,'')
  assert.equal(await game.transcribe(wav),'')
  call.abort()
  assert.deepEqual(local.workerPids(),[pid])
  game.scheduleRelease(20)
  await new Promise(resolve=>setTimeout(resolve,80))
  assert.deepEqual(local.workerPids(),[])
  const next=new AbortController()
  await speech.warm(cfg,next.signal)
  assert.equal(local.workerPids().length,1)
  next.abort()
  assert.deepEqual(local.workerPids(),[])
  await assert.rejects(local.manage(dir,dir,'python',{op:'enroll',name:'silent',consent:true,pcm:Buffer.alloc(128000).toString('base64')}),/有效语音太短/)
  assert.deepEqual(local.workerPids(),[])
})
