(() => {
  const pages = [
    ['陪伴', [
      ['foxy-oopz','OOPZ 语音','M4 14v-3a8 8 0 0 1 16 0v6a2 2 0 0 1-2 2h-2v-8h4M4 11H3v6a2 2 0 0 0 2 2h2v-8H4M18 19q0 3-6 3'],
      ['foxy-game','游戏陪伴','M8 6h8q4 0 5 6l1 5q0 5-4 2l-3-3H9l-3 3q-4 3-4-2l1-5q1-6 5-6M6 11h4m-2-2v4m7-2h.1m2.9-2h.1'],
      ['chat','对话','M21 11a9 8 0 0 1-9 8l-4-1-5 2 1-5a9 8 0 1 1 17-4ZM8 11h.1m4 0h.1m4 0h.1'],
    ]],
    ['社交平台', [
      ['foxy-bili','哔哩哔哩','M8 3l3 4m5-4-3 4M5 7h14q3 0 3 3v8q0 3-3 3H5q-3 0-3-3v-8q0-3 3-3ZM8 12v3m8-3v3'],
      ['foxy-weibo','微博','M15 7a5 5 0 0 1 4 4M15 3a9 9 0 0 1 8 8M4 12q6-8 8-5l-1 3q7-3 5 2 6 3 1 7-7 5-14 0-3-3 1-7ZM8 16a2 2 0 1 0 4 0 2 2 0 1 0-4 0'],
    ]],
    ['个性化', [
      ['core','角色设置','M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0ZM4 21a8 7 0 0 1 16 0Z'],
      ['foxy-memory','长期记忆','M5 4q0-1 2-1h12v18H7a2 2 0 0 1-2-2ZM5 19q0-2 2-2h12M9 7h6m-6 4h4'],
    ]],
  ]
  const nav = document.querySelector('#navigation')
  for (const [title, items] of pages) {
    const heading = document.createElement('h2')
    heading.textContent = title
    nav.append(heading)
    for (const [id, label, path] of items) {
      const button = document.createElement('button')
      button.className = 'topnav-tab foxy-console-tab'
      button.dataset.tab = id
      button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg><span>' + label + '</span>'
      nav.append(button)
    }
  }
  window.Voiceprints = function Voiceprints({platform,settings,onChange}) {
    const h=React.createElement
    const [items,setItems]=React.useState([])
    const [message,setMessage]=React.useState('')
    const [busy,setBusy]=React.useState(false)
    const [name,setName]=React.useState('')
    const [consent,setConsent]=React.useState(false)
    const file=React.useRef()
    async function update(body) {
      setBusy(true)
      setMessage('')
      try {
        if (body?.op==='enroll') {
          const input=file.current.files?.[0]
          if (!input || input.size>10000000) throw Error('请选择不超过 10 MB 的录音')
          const ctx=new OfflineAudioContext(1,16000,16000)
          const audio=await ctx.decodeAudioData(await input.arrayBuffer())
          if (audio.duration<3 || audio.duration>30) throw Error('录音长度应为 3 至 30 秒')
          const pcm=new Int16Array(audio.length)
          const channel=audio.getChannelData(0)
          for (let i=0;i<pcm.length;i++) pcm[i]=Math.round(Math.max(-1,Math.min(1,channel[i]))*32767)
          const bytes=new Uint8Array(pcm.buffer)
          let raw=''
          for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192))
          body={...body,pcm:btoa(raw),name,consent}
        }
        const response=await fetch('/api/foxy-'+platform+'/speech/profiles',body?{
          method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)
        }:{})
        const data=await response.json()
        if (!response.ok) throw Error(data.error)
        setItems(data.profiles)
        if(body?.op==='enroll'){setName('');setConsent(false);if(file.current)file.current.value=''}
        if(body)setMessage(body.op==='remove'?'声纹已删除':'声纹已登记，开启匹配后请保存设置')
      } catch(error){setMessage(error.message)} finally{setBusy(false)}
    }
    return h('details',{className:'voiceprints',onToggle:e=>{if(e.currentTarget.open)void update()}},
      h('summary',null,'本地声纹 · '+(settings?.voiceprintEnabled?'已启用':'未启用')),
      h('p',null,'OOPZ 与游戏共享登记库，匹配开关分别保存。支持 SenseVoice 和 Qwen3-ASR。声纹在本机加密，匹配的称呼可能进入模型上下文和通话摘要。'),
      h('label',null,h('input',{type:'checkbox',checked:!!settings?.voiceprintEnabled,onChange:e=>onChange(e.target.checked)}),' 匹配已登记的声音'),
      h('p',null,'选择 3–30 秒清晰单人录音，建议 8–15 秒。登记或删除立即生效。'),
      h('div',{className:'voiceprint-row'},
        h('input',{placeholder:'成员称呼',value:name,maxLength:24,onChange:e=>setName(e.target.value)}),
        h('input',{ref:file,type:'file',accept:'audio/*'})),
      h('label',null,h('input',{type:'checkbox',checked:consent,onChange:e=>setConsent(e.target.checked)}),' 这是我的声音，或已获说话人同意登记'),
      h('button',{className:'ghost-btn',disabled:busy||!consent||!name.trim(),onClick:()=>update({op:'enroll'})},busy?'处理中…':'登记声纹'),
      message&&h('p',{role:'status'},message),
      ...items.map(item=>h('div',{className:'voiceprint-row',key:item.id},item.name,
        h('button',{className:'ghost-btn',disabled:busy,onClick:()=>{if(confirm('从两个模块的共享库删除该声纹？'))void update({op:'remove',id:item.id})}},'删除'))))
  }
  window.SpeechCheck = function SpeechCheck({ platform, dirty }) {
    const h = React.createElement
    const [report, setReport] = React.useState(null)
    const [busy, setBusy] = React.useState(false)
    async function check() {
      setBusy(true)
      try {
        const r = await fetch('/api/foxy-' + platform + '/speech/check', { method:'POST', body:'{}', headers:{'content-type':'application/json'} })
        if (!r.ok) throw Error()
        setReport(await r.json())
      } catch { setReport({error:'无法读取检测结果'}) }
      finally { setBusy(false) }
    }
    return h('div',{className:'speech-check'},
      h('button',{type:'button',className:'ghost-btn',disabled:busy || dirty,onClick:check}, busy ? '正在检查…' : '检查本地语音环境'),
      h('span',null,dirty ? '请先保存设置' : '只检查程序和模型文件，不录音、不进频道'),
      !dirty && report && h('div',{role:'status'},report.error || report.checks.map(({label,ok}) =>
        h('span',{ key:label,className:ok?'ready':'missing' },(ok?'✓ ':'未就绪  ')+label)),
        report.model && h('p',null,report.model)))
  }
  // Settings views stay mounted to keep drafts. Only the active one needs live UI polling.
  window.observePage = (id, refresh, interval) => {
    const visible = () => !document.hidden && window.__FOXY_CONSOLE__?.active === id
    const run = () => { if (visible()) void refresh() }
    const timer = setInterval(run, interval)
    document.addEventListener('visibilitychange', run)
    window.addEventListener('foxy-page', run)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', run)
      window.removeEventListener('foxy-page', run)
    }
  }
  const accounts = {}
  const labels = { empty:'未登录', checking:'检测中', valid:'已登录', expired:'登录已失效', unknown:'暂时无法确认' }
  function publish(name, value) {
    accounts[name] = value
    const button = nav.querySelector('[data-tab="foxy-' + name + '"]')
    button.dataset.state = value.state
    button.title = labels[value.state]
    button.dataset.label = {empty:'未登录',checking:'检测中',valid:'已登录',expired:'已失效',unknown:'待确认'}[value.state]
    button.setAttribute('aria-label', button.querySelector('span').textContent + '，' + labels[value.state])
    window.dispatchEvent(new Event('account-' + name))
  }
  async function check(name, force = false) {
    const token = {}
    publish(name, { state: 'checking', token })
    let data
    try {
      const response = await fetch('/api/foxy-' + name + '/account', { method: force ? 'POST' : 'GET' })
      if (!response.ok) throw Error()
      data = await response.json()
    } catch { data = { state: 'unknown' } }
    if (accounts[name].token === token) publish(name, data)
  }
  window.refreshAccount = name => check(name)
  window.FoxyAccount = function Account({ platform, saved }) {
    const [data, set] = React.useState(accounts[platform])
    React.useEffect(() => {
      const update = () => set(accounts[platform])
      window.addEventListener('account-' + platform, update)
      check(platform)
      return () => window.removeEventListener('account-' + platform, update)
    }, [platform, saved])
    const state = data?.state || 'checking'
    return React.createElement('div', { className: 'account-check', 'data-state': state, role: 'status' },
      React.createElement('strong', null, labels[state]),
      data?.checkedAt && React.createElement('span', null, new Date(data.checkedAt).toLocaleTimeString('zh-CN', { hour:'2-digit', minute:'2-digit' }) + ' 检测'),
      saved && React.createElement('button', { type:'button', disabled: state === 'checking', onClick: () => check(platform,true) }, '重新检测'))
  }
  for (const name of ['bili','weibo']) {
    check(name)
    function refreshIfStale() {
      const current = accounts[name]
      if (!current || current.state === 'checking' || current.state === 'empty') return
      const elapsed = Date.now() - (current.checkedAt || 0)
      if (elapsed >= (current.state === 'unknown' ? 60000 : 600000)) check(name)
    }
    setInterval(refreshIfStale, 60000)
    window.addEventListener('focus', refreshIfStale)
    window.addEventListener('online', () => check(name,true))
  }
})()
