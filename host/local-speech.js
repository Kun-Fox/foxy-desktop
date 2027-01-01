'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { randomUUID } = require('node:crypto')
const workers = new Map()

function releaseIdle(worker) {
  if (!worker.owners.size && worker.queue.every(job=>job.signal?.aborted)) worker.close()
}

function request(dir,python,body,signal) {
  signal?.throwIfAborted()
  const key = JSON.stringify([dir,python,body.engine || 'sensevoice'])
  let worker = workers.get(key)
  if (!worker) {
    if (workers.size >= 2) {
      const idle = [...workers.values()].find(item=>!item.queue.length && !item.owners.size)
      if (!idle) throw Error('本地语音服务正忙')
      idle.close()
    }
    const child = spawn(python,['-B','-u',path.join(__dirname,'speech_worker.py'),dir], {
      windowsHide:true,stdio:['pipe','pipe','ignore'],env:{...process.env,PYTHONIOENCODING:'utf-8'}
    })
    const queue = []
    const close = () => {
      if (workers.get(key)!==worker) return
      workers.delete(key)
      for (const [owner,release] of worker.owners) owner.removeEventListener('abort',release)
      worker.owners.clear()
      child.kill()
      for (const job of queue.splice(0)) job.finish({error:'本地语音进程已退出，请检查 Python、numpy 和 sherpa-onnx'})
    }
    worker = {child,queue,close,owners:new Map()}
    workers.set(key,worker)
    child.on('error',close)
    child.stdin.on('error',close)
    child.once('exit',close)
    createInterface({input:child.stdout}).on('line',line=>{
      if (!queue.length) return
      try {
        const result=JSON.parse(line)
        queue.shift().finish(result)
        releaseIdle(worker)
      } catch { close() }
    })
  }
  if (body.op==='warm' && signal && !worker.owners.has(signal)) {
    const release = () => {
      worker.owners.delete(signal)
      releaseIdle(worker)
    }
    worker.owners.set(signal,release)
    signal.addEventListener('abort',release,{once:true})
  }
  if (worker.queue.length>=8) throw Error('语音队列已满')
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason)
    const timer=setTimeout(worker.close,45000)
    signal?.addEventListener('abort',abort,{once:true})
    worker.queue.push({signal,finish(result){
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
      if (result.error) reject(Error(result.error))
      else resolve(result)
    }})
    worker.child.stdin.write(JSON.stringify(body)+'\n')
  })
}

function dispose() {
  for (const worker of workers.values()) worker.close()
}

function match(vector,profiles) {
  if (!vector || !profiles.length) return ''
  const ranked=profiles.map(p=>({name:p.name,score:vector.reduce((n,x,i)=>n+x*p.vector[i],0)}))
    .sort((a,b)=>b.score-a.score)
  const first=ranked[0]
  return first.score>=0.65 && first.score-(ranked[1]?.score ?? 0)>=0.08 ? first.name : ''
}

function storage() {
  const safe=process.versions.electron && require('electron').safeStorage
  if (!safe?.isEncryptionAvailable?.()) throw Error('系统加密不可用，无法管理声纹')
  return safe
}

function profiles(home) {
  const file=path.join(home,'speech-to-text','profiles.bin')
  if (!fs.existsSync(file)) return []
  return JSON.parse(storage().decryptString(fs.readFileSync(file)))
}

function save(home,items) {
  const file=path.join(home,'speech-to-text','profiles.bin')
  fs.mkdirSync(path.dirname(file),{recursive:true})
  if (!items.length) return fs.rmSync(file,{force:true})
  fs.writeFileSync(file+'.tmp',storage().encryptString(JSON.stringify(items)))
  fs.renameSync(file+'.tmp',file)
}

async function manage(home,dir,python,body) {
  const items=profiles(home)
  if (body?.op==='enroll') {
    const name=String(body.name || '').trim()
    if (!name || name.length>24 || /[\r\n:：]/.test(name)) throw Error('请填写 1 至 24 字的称呼，不含冒号和换行')
    if (body.consent!==true || typeof body.pcm!=='string' || body.pcm.length>1280000) throw Error('请确认已获授权并选择 3 至 30 秒的音频')
    if (!fs.existsSync(path.join(dir,'campplus.onnx')) || !fs.existsSync(path.join(dir,'silero_vad.onnx'))) throw Error('请先安装 CAM++ 和 Silero 模型')
    const {vector}=await request(dir,python,{op:'enroll',pcm:body.pcm})
    const latest=profiles(home)
    if (latest.length>=30 || latest.some(p=>p.name===name)) throw Error('称呼已存在或已达到 30 人上限')
    if (match(vector,latest)) throw Error('与已有声纹过于相似，请先核对已登记成员')
    latest.push({id:randomUUID(),name,vector})
    save(home,latest)
  } else if (body?.op==='remove') {
    save(home,items.filter(p=>p.id!==body.id))
  }
  return profiles(home).map(({id,name})=>({id,name}))
}

async function recognize(home,dir,python,wav,identify,signal,engine='sensevoice') {
  let members=[]
  if (identify) {
    try { members=profiles(home) } catch { throw Error('声纹解密失败，请核对 Windows 用户或关闭声纹匹配') }
  }
  const result=await request(dir,python,{op:'stt',engine,wav:(Buffer.isBuffer(wav)?wav:fs.readFileSync(wav)).toString('base64'),identify:!!members.length},signal)
  const parts=result.parts.map(({text,vector})=>({text,name:match(vector,members)}))
  return {text:parts.map(p=>p.text).join(' '),parts,provider:engine==='qwen3'?'Qwen3-ASR':'SenseVoice',vad:result.vad,identify}
}
module.exports={workerPids:()=>[...workers.values()].map(w=>w.child.pid),request,dispose,match,manage,recognize}
