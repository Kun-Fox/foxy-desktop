'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const speech = require('../host/speech')

test('model actions cannot hold buttons, send text or clamp invalid points to screen edges', async () => {
  const {validateModelAction,normalizeAction} = await import('../modules/foxy-game/lib/actions.js')
  for (const action of [
    { type:'mouse', x:null, y:0 },
    { type:'mouse', x:3, y:0 },
    { type:'mouse', x:0.5, y:0.5, action:'down' },
    { type:'key', key:'W', action:'down' },
    { type:'key', key:'F12' },
    { type:'key', key:'F4', modifiers:['alt'] },
    { type:'text', text:'test' },
  ]) assert.throws(()=>validateModelAction(action))
  assert.equal(normalizeAction({type:'none'}).type,'none')
  assert.doesNotThrow(()=>validateModelAction({type:'key',key:'A',durationMs:100}))
})

test('automatic local speech recognition chooses only an available model and preserves explicit choices', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'foxy-model-'))
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}))
  const config = {sttModelDir:root,sttProvider:'auto'}
  assert.equal(speech.provider(root,config),'windows')
  fs.writeFileSync(path.join(root,'tokens.txt'),'test')
  assert.equal(speech.provider(root,config),'windows')
  fs.writeFileSync(path.join(root,'model.int8.onnx'),'test')
  assert.equal(speech.provider(root,config),'sensevoice')
  assert.equal(speech.provider(root,{...config,sttProvider:'windows'}),'windows')
  assert.equal(speech.provider(root,{...config,sttProvider:'legacy'}),speech.provider(root,{...config,sttProvider:'auto'}))
  assert.equal(speech.provider(root,{...config,sttProvider:'none'}),'none')
})

test('stopping game audio cancels pending synthesis without using the fallback speaker', async t => {
  const previous = process.env.FOXY_HOME
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'foxy-voice-'))
  process.env.FOXY_HOME = root
  t.after(()=>{
    if(previous === undefined) delete process.env.FOXY_HOME
    else process.env.FOXY_HOME = previous
    fs.rmSync(root,{force:true,recursive:true})
  })
  const {GameVoice} = await import('../modules/foxy-game/lib/voice.js')
  const voice = new GameVoice()
  const entered = Promise.withResolvers()
  t.mock.method(globalThis,'fetch',async (_,options)=>{
    entered.resolve()
    return await new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}))
  })
  const playback = voice.speak('测试',{ttsProvider:'gpt-sovits',ttsRefAudio:'test.wav',ttsFallback:false})
  await entered.promise
  await voice.stop()
  assert.equal((await playback).cancelled,true)
  assert.equal(voice.running,false)
  assert.equal(voice.speaking,false)
})
