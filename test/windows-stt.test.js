'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {readFileSync, unlinkSync} = require('node:fs')
const {spawnSync} = require('node:child_process')

test('Windows STT retains the final phrase at EOF and ignores silent input', {
  skip: process.platform !== 'win32', timeout: 45000,
}, async t => {
  const run = (cmd,args) => spawnSync(cmd,args,{windowsHide:true,timeout:10000})
  if (run('ffmpeg',['-version']).status !== 0 ||
      run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
        require.resolve('../host/recognize.ps1'),'-Check']).status !== 0) {
    return t.skip('requires FFmpeg and the Windows zh-CN speech recognizer')
  }
  const {synthesize, transcribe} = await import('../modules/foxy-oopz/lib/voice.js')
  const options = {ttsProvider:'windows-sapi',sttProvider:'windows',ttsVoice:'Microsoft Huihui Desktop'}
  const audio = await synthesize({},options,'你好，今天天气很好，我们一起去公园散步吧。')
  try {
    const result = await transcribe({},options,readFileSync(audio.file),'audio/wav')
    assert.equal(result.provider,'windows')
    assert.ok(result.text.length > 0)
    const silence = run('ffmpeg',['-loglevel','error','-f','lavfi','-i','anullsrc=r=16000:cl=mono','-t','2','-f','wav','pipe:1'])
    assert.equal(silence.status,0)
    assert.equal((await transcribe({},options,silence.stdout,'audio/wav')).text,'')
  } finally { unlinkSync(audio.file) }
})
