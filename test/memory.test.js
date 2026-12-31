'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const voice = {role:'assistant',platform:'oopz',sourceLabel:'OOPZ 语音',speakerLabel:'Foxy',
  channelType:'oopz_voice',channelId:'ch',conversationId:'oopz:oopz_voice:area:ch',sessionId:'call1'}
async function setup(t,config={}) {
  const {apply} = await import('../modules/foxy-memory/lib/index.js')
  const previous = process.env.FOXY_HOME
  const home = process.env.FOXY_HOME = fs.mkdtempSync(path.join(os.tmpdir(),'foxy-memory-'))
  let instance
  function start(){
    instance = apply({foxy:{registerMemoryProvider:()=>()=>{}},provide(){},route(){}},config)
    return instance.provider
  }
  t.after(async()=>{
    await instance.dispose()
    if(previous===undefined)delete process.env.FOXY_HOME
    else process.env.FOXY_HOME=previous
    fs.rmSync(home,{recursive:true,force:true})
  })
  return {provider:start(),restart:async()=>{await instance.dispose();return start()}}
}

test('memory: channel isolation, attribution, filters, pagination and concurrent archive survive restart',async t=>{
  const {provider:p,restart}=await setup(t)
  const a=await p.record({...voice,text:'约好周日打游戏'})
  await p.record({...voice,conversationId:'oopz:oopz_voice:other:ch',text:'另一个频道'})
  await p.record({...voice,conversationId:'oopz:oopz_text:area:ch',role:'user',speakerLabel:'小明',text:'文字游戏'})
  await p.record({role:'user',text:'桌面游戏'})
  assert.equal((await p.listPage({platform:'oopz',keyword:'游戏'})).total,2)
  assert.equal((await p.listPage({platform:'oopz',page:2,limit:1})).items[0].content,'另一个频道')
  assert.equal((await p.search('小明',{platform:'oopz'})).length,1)
  assert.equal(await p.context({...voice,query:'周日'}),'Foxy：约好周日打游戏')
  await Promise.all([p.archive(a.id),p.record({...voice,text:'新记忆'})])
  const next=await restart()
  assert.equal((await next.listPage({status:'*'})).total,5)
  assert.equal((await next.search('周日',{platform:'oopz',status:'archived'})).length,1)
  assert.equal(await next.context(voice),'Foxy：新记忆')
  assert.equal(next.stats().platforms.oopz.active,3)
})

test('LivingMemory: isolate context, retry after restart, drain concurrent writes, remote archive',async t=>{
  let offline=true,hold=false
  const entered=Promise.withResolvers(),resume=Promise.withResolvers()
  const rows=[],archives=[]
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url.origin,'http://127.0.0.1:12345')
    assert.equal(url.search,'')
    const body=JSON.parse(options.body)
    if(url.pathname==='/list'){
      const items=rows.filter(row=>(!body.platform||row.platform===body.platform)&&(!body.keyword||row.keywords.includes(body.keyword)))
      return Response.json({ok:true,items,total:items.length})
    }
    if(url.pathname==='/archive'){
      archives.push(body)
      return Response.json({ok:true,archived:1})
    }
    assert.equal(url.pathname,'/ingest')
    if(offline)throw Error('offline')
    if(hold){entered.resolve();await resume.promise}
    for(const m of body.messages)rows.push({id:m.text,presetId:body.presetId,content:m.text,keywords:body.keywords,status:'active',sourceConversationId:body.conversationId,createdAt:m.at})
    return Response.json({ok:true,created:body.messages.length})
  })
  const {provider:p,restart}=await setup(t,{provider:'livingmemory',bridgeUrl:'http://127.0.0.1:12345',bridgePresetId:'demo'})
  await p.record({...voice,text:'约好去公园'})
  assert.equal(p.stats().pending,1)
  const q=await restart()
  offline=false;hold=true
  const job=q.sync()
  await entered.promise
  const second=q.record({...voice,text:'第二条'})
  resume.resolve()
  await Promise.all([second,job])
  await q.sync()
  assert.deepEqual(rows.map(x=>x.content),['约好去公园','第二条'])
  assert.equal(q.stats().pending,0)
  rows.push({...rows[0],content:'别的频道',sourceConversationId:'other'})
  assert.equal((await q.listPage({platform:'oopz',keyword:'公园'})).total,1)
  assert.equal(await q.context(voice),'约好去公园\n第二条')
  await q.archive('example')
  assert.deepEqual(archives,[{presetId:'demo',ids:['example']}])
})
