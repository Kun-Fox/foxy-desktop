'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')

test('Azure voices match the Foxy preset and escape text and role', async () => {
  const {azureSsml} = await import('../modules/foxy-oopz/lib/azure.js')
  const {normalizeSettings} = await import('../modules/foxy-oopz/lib/settings.js')
  const s = normalizeSettings({azureRole:'Boy"<'})
  const xml = azureSsml(s,'你好 & <break/>')
  assert.match(xml,/zh-CN-XiaomoNeural/)
  assert.match(xml,/style="cheerful" styledegree="1.10" role="Boy&quot;&lt;"/)
  assert.match(xml,/rate="\+0%" pitch="\+10%" volume="\+0%"/)
  assert.match(xml,/你好 &amp; &lt;break\/&gt;/)
  assert.match(azureSsml(s,'难过，抱抱'),/style="sad"/)
  assert.doesNotMatch(azureSsml({...s,azureAutoEmotion:false,azureStyle:'general'},'难过'),/express-as/)
})

test('Azure only sends credentials to its regional host and handles invalid responses', async () => {
  const {azureAudio} = await import('../modules/foxy-oopz/lib/azure.js')
  const {normalizeSettings} = await import('../modules/foxy-oopz/lib/settings.js')
  const s = normalizeSettings({azureKey:'fixture'})
  const wav = Buffer.alloc(64)
  wav.write('RIFF'); wav.write('WAVE',8)
  let count = 0
  const request = async (url,options) => {
    count++
    assert.equal(url,'https://eastasia.tts.speech.microsoft.com/cognitiveservices/v1')
    assert.equal(options.redirect,'error')
    assert.equal(options.headers['Ocp-Apim-Subscription-Key'],'fixture')
    assert.equal(options.headers['X-Microsoft-OutputFormat'],'riff-48khz-16bit-mono-pcm')
    assert.ok(!options.body.includes('fixture'))
    return new Response(wav)
  }
  assert.deepEqual(await azureAudio(s,'你好',null,request),wav)
  await assert.rejects(azureAudio({...s,azureRegion:'bad.example/'},'你好',null,request),/区域/)
  await assert.rejects(azureAudio({...s,azureKey:''},'你好',null,request),/密钥/)
  assert.equal(count,1)
  await assert.rejects(azureAudio(s,'你好',null,async()=>new Response('fixture',{status:401})),/^Error: Azure .*401，请检查密钥和区域$/)
  await assert.rejects(azureAudio(s,'你好',null,async()=>new Response('invalid')),/WAV/)
  await assert.rejects(azureAudio(s,'你好',AbortSignal.abort(),async(url,o)=>o.signal.throwIfAborted()),/取消合成/)
})
