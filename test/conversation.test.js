'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
const api = import('../modules/foxy-oopz/lib/conversation.js')
const settings = { replyEnabled:true, replyMode:'trigger', followupSeconds:25, interruptible:true,
  triggerWords:['Foxy'], fuzzyWake:true, replyCooldownMs:1000, speakerNames:'12=明明\n34：阿花' }

test('wake aliases are explicit and do not turn unrelated words into wake commands', async () => {
  const {wakeMatch,speakerName} = await api
  for (const str of ['你好 Foxy!','Foxie','福克西','佛、克希','小狐狸','FOXY你好','佛系在吗','福西','F O X Y','hey fox']) {
    assert.ok(wakeMatch(settings,str),str)
  }
  for (const str of ['复习一下','Firefox','foxyproxy','分析一下','我这个人很佛系','佛系玩家','好天气']) assert.equal(wakeMatch(settings,str),false,str)
  assert.equal(wakeMatch({...settings,fuzzyWake:false},'福克西'),false)
  assert.equal(wakeMatch({...settings,triggerWords:[]},'Foxy'),false)
  assert.equal(wakeMatch({...settings,triggerWords:['团子']},'小狐狸'),false)
  assert.equal(speakerName(settings,'12'),'明明')
  assert.equal(speakerName(settings,'34'),'阿花')
  assert.equal(speakerName(settings,'56'),'OOPZ 56')
})

test('only the caller can follow up or interrupt, a stopped task never resumes', async t => {
  const {conversation} = await api
  const jobs = []
  let clock = 100
  const dialog = conversation(settings,job=>{
    jobs.push(job)
    return new Promise(resolve=>job.cancel.signal.addEventListener('abort',resolve,{once:true}))
  },assert.fail,()=>clock)
  t.after(()=>dialog.close())
  dialog.hear('1','小狐狸，帮我一下')
  dialog.hear('2','不相关')
  await delay(260)
  assert.equal(jobs[0].uid,'1')
  dialog.activity(['2'],false)
  assert.ok(!jobs[0].cancel.signal.aborted)
  dialog.activity(['1'],false)
  assert.ok(jobs[0].cancel.signal.aborted)
  dialog.hear('1','等会我换个问题')
  dialog.hear('1','最新的一句')
  await delay(250)
  assert.equal(jobs.length,1)
  dialog.activity([],false)
  await delay(250)
  assert.equal(jobs[1].text,'最新的一句')
  dialog.hear('1','Foxy，先别说了')
  assert.ok(jobs[1].cancel.signal.aborted)
  assert.equal(dialog.status().focus,'')
  dialog.hear('1','Foxy 你在吗')
  clock += 26000
  assert.equal(dialog.status().focus,'')
  dialog.close()
  await delay(250)
  assert.equal(jobs.length,2)
})

test('natural mode defers to direct requests and respects interruption switch', async t=>{
  const {conversation} = await api
  const jobs = []
  const dialog = conversation({...settings,replyMode:'natural',interruptible:false},job=>{
    jobs.push(job)
    return new Promise(resolve=>job.cancel.signal.addEventListener('abort',resolve,{once:true}))
  },assert.fail)
  t.after(()=>dialog.close())
  dialog.hear('3','今天怎么样')
  await delay(230)
  assert.equal(jobs[0].ambient,true)
  dialog.activity(['3'],false)
  assert.equal(jobs[0].cancel.signal.aborted,false)
  dialog.reset()
  dialog.hear('3','福克西你在干嘛呢')
  dialog.hear('4','别人说话')
  await delay(250)
  assert.equal(jobs[1].ambient,false)
  assert.equal(jobs[1].uid,'3')
})

test('cooldown coalesces supplemental speech without dropping the next reply', async t=>{
  const {conversation} = await api
  const texts = []
  const dialog = conversation({...settings,replyMode:'all',replyCooldownMs:500},job=>texts.push(job.text),assert.fail)
  t.after(()=>dialog.close())
  dialog.hear('1','一')
  await delay(240)
  dialog.hear('1','二')
  dialog.hear('1','三')
  await delay(230)
  assert.deepEqual(texts,['一'])
  await delay(340)
  assert.deepEqual(texts,['一','三'])
})
