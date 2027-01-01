(() => {
  'use strict'
  const React = window.React
  const h = React.createElement
  const { useEffect } = React
  const API = '/api/foxy-oopz'
  const PANEL_ID = 'foxy-oopz'



  async function request(path, options = {}) {
    const response = await fetch(API + path, {
      headers: { 'content-type': 'application/json', ...(options.headers || {}) },
      ...options,
    })
    let body = {}
    try { body = await response.json() } catch {}
    if (!response.ok || body.ok === false) throw new Error(body.error || `HTTP ${response.status}`)
    return body
  }

  const css = `
    .fo-page { padding: 28px 32px 44px; max-width: 900px; color: var(--dsw-alias-label-primary, #1f2328); height: 100%; overflow: auto; box-sizing: border-box; overflow-anchor: none; }
    .fo-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 18px; }
    .fo-eyebrow { margin: 0 0 6px; color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 11px; letter-spacing: .12em; text-transform: uppercase; }
    .fo-head h1 { margin: 0; font-size: 22px; line-height: 1.25; }
    .fo-head p { margin: 6px 0 0; color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 12px; }
    .fo-badge { flex: none; border: 1px solid var(--dsw-alias-bg-layer-3, #e5e7eb); border-radius: 999px; padding: 4px 10px; color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 11px; }
    .fo-card { margin-bottom: 14px; padding: 18px 20px; border: 1px solid var(--dsw-alias-bg-layer-3, #e5e7eb); border-radius: 12px; background: var(--dsw-alias-bg-layer-1, #fff); }
    .fo-card h2 { margin: 0; font-size: 15px; }
    .fo-card > p { margin: 5px 0 14px; color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 12px; line-height: 1.6; }
    .fo-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 18px; }
    .fo-field { min-width: 0; }
    .fo-field label { display: block; color: var(--dsw-alias-label-secondary, #4b5563); font-size: 12px; font-weight: 600; }
    .fo-field small { display: block; margin-top: 3px; color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 11px; line-height: 1.45; }
    .fo-field input, .fo-field select { width: 100%; box-sizing: border-box; margin-top: 5px; padding: 7px 9px; border: 1px solid var(--dsw-alias-bg-layer-3, #e5e7eb); border-radius: 7px; background: var(--dsw-alias-bg-layer-2, #f7f7f8); color: inherit; font: inherit; font-size: 12px; }
    .fo-field textarea { width: 100%; box-sizing: border-box; margin-top: 5px; padding: 8px 9px; min-height: 100px; resize: vertical; border: 1px solid var(--dsw-alias-bg-layer-3, #e5e7eb); border-radius: 7px; background: var(--dsw-alias-bg-layer-2, #f7f7f8); color: inherit; font: inherit; font-size: 12px; }
    .fo-toggle { display: flex; position: relative; align-items: flex-start; gap: 10px; margin-top: 10px; cursor: pointer; }
    .fo-toggle button { position: relative; flex: none; width: 32px; height: 18px; margin-top: 1px; border: 0; border-radius: 999px; background: var(--dsw-alias-bg-layer-3, #d1d5db); padding: 0; cursor: pointer; }
    .fo-toggle button::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform .15s ease; }
    .fo-toggle[data-on="true"] button { background: #2f7d4a; }
    .fo-toggle[data-on="true"] button::after { transform: translateX(14px); }
    .fo-toggle strong { display: block; font-size: 12px; }
    .fo-toggle small { display: block; margin-top: 2px; color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 11px; }
    .fo-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
    .fo-btn { border: 1px solid var(--dsw-alias-bg-layer-3, #e5e7eb); border-radius: 7px; padding: 7px 12px; background: transparent; color: inherit; font: inherit; font-size: 12px; cursor: pointer; }
    .fo-btn.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
    .fo-btn.danger { color: #a33; border-color: rgba(180,40,40,.35); }
    .fo-btn:disabled { opacity: .55; cursor: default; }
    .fo-alert { margin: 10px 0 0; padding: 8px 10px; border-radius: 7px; font-size: 12px; }
    .fo-error { color: #a33; background: rgba(180,40,40,.08); }
    .fo-ok { color: #2f7d4a; background: rgba(40,130,70,.08); }
    .fo-muted { margin: 8px 0; color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 12px; }
    .fo-members { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
    .fo-chip { border: 1px solid var(--dsw-alias-bg-layer-3, #e5e7eb); border-radius: 999px; background: transparent; color: inherit; font: inherit; font-size: 11px; padding: 3px 8px; cursor: pointer; }
    .fo-monitor { max-height: 48vh; overflow:auto; margin-top:14px; padding-right:5px; }
    .fo-line { border-radius:8px; margin:8px 0; padding:12px 14px; background:#182329; border-left:3px solid #60c9c2; }
    .fo-line.out { background:#2b211e; border-color:#fa9765 }
    .fo-line header { display:flex; align-items:center; flex-wrap:wrap; gap:9px; color:#b9c4d0; font-size:12px }
    .fo-line .fo-replay { padding:4px 10px; font-size:12px; color:#85e2dc; background:#203539; border:1px solid #386064; border-radius:6px; cursor:pointer }
    .fo-line .fo-replay:hover { background:#2c484b }
    .fo-line audio { display:block; width:min(100%,420px); height:36px; margin-top:10px; color-scheme:dark }
    .fo-line strong { color:#85e2dc }
    .fo-line.out strong { color:#ffb590 }
    .fo-line time { margin-left:auto; font-variant-numeric:tabular-nums }
    .fo-line p { white-space:pre-wrap; overflow-wrap:anywhere; margin:7px 0 0; color:#f4f6fa; font-size:14px; line-height:1.6 }
    .fo-log { margin-top: 10px; border-top: 1px solid var(--dsw-alias-bg-layer-3, #e5e7eb); }
    .fo-row { padding: 9px 0; border-bottom: 1px solid var(--dsw-alias-bg-layer-3, #e5e7eb); font-size: 12px; }
    .fo-row small { color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 11px; }
    @media (max-width: 720px) { .fo-page { padding: 20px 16px 32px; } .fo-grid { grid-template-columns: 1fr; } }
  `

  function Icon({ size = 18 }) {
    return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      h('path', { d: 'M4 6h16v10H9l-5 4V6Z' }),
      h('path', { d: 'M8 10h8M8 13h5' }),
      h('circle', { cx: 18, cy: 5, r: 2 }),
    )
  }

  function Toggle({ checked, onChange, label, hint, disabled }) {
    return h('div', { className: 'fo-toggle', 'data-on': checked ? 'true' : 'false', onClick: () => !disabled && onChange(!checked) },
      h('button', { type: 'button', role: 'switch', 'aria-label': label, 'aria-checked': checked, disabled }),
      h('span', null, h('strong', null, label), hint ? h('small', null, hint) : null),
    )
  }

  function Replay({clip}) {
    const ref = React.useRef(null)
    const [failed,setFailed] = React.useState(false)
    React.useEffect(()=>{
      const audio = ref.current
      return ()=>{ audio.pause(); audio.removeAttribute('src'); audio.load() }
    },[])
    return h(React.Fragment,null,
      h('audio',{ref,controls:true,autoPlay:true,controlsList:'nodownload',src:API+'/monitor/replay?key='+encodeURIComponent(clip),
        'aria-label':'收到的原声',onError:()=>setFailed(true)}),
      failed && h('p',{role:'alert'},'原声已过期或无法播放。'))
  }

  function VoiceMonitor({settings}) {
    const [view,setView] = React.useState({rows:[],phase:'连接中'})
    const [filter,setFilter] = React.useState('all')
    const [clip,setClip] = React.useState(null)
    React.useEffect(()=>{
      const stop = ()=>{ if (document.hidden || window.__FOXY_CONSOLE__?.active !== PANEL_ID) setClip(null) }
      window.addEventListener('foxy-page',stop)
      document.addEventListener('visibilitychange',stop)
      return ()=>{
        window.removeEventListener('foxy-page',stop)
        document.removeEventListener('visibilitychange',stop)
      }
    },[])
    const [failure,setFailure] = React.useState('')
    const version = React.useRef(0)
    async function load(clear=false) {
      if (clear) setClip(null)
      const token = ++version.current
      try {
        const data = await request('/monitor',clear ? {method:'POST',body:'{}'} : {})
        if (token === version.current) { setView(data); setFailure('') }
      } catch (e) { if (token === version.current) setFailure(e.message) }
    }
    React.useEffect(()=>{
      void load()
      const off = window.observePage('foxy-oopz',()=>load(),600)
      return ()=>{ version.current++; off() }
    },[])
    const rows = view.rows.filter(row=>filter==='all' || filter===row.kind)
    return h(Section,{title:'语音测试',description:'对照识别原文与送去合成的台词。最新在上，保留最近 100 条，下一通自动清空。'},
      h('div',{className:'fo-actions'},
        h('span',{className:'fo-muted'},view.phase),
        ...[['all','全部'],['in','语音识别'],['out','Foxy 输出']].map(([key,label])=>
          h('button',{key,className:'fo-btn'+(key===filter?' primary':''),onClick:()=>{setClip(null);setFilter(key)}},label)),
        h('button',{className:'fo-btn',disabled:!view.rows.length,onClick:()=>load(true)},'清空显示')),
      h('p',{className:'fo-muted'},'原声仅在本机回放，最多暂存 10 段、每段 10 分钟。清空显示会删除原声。建议戴耳机，避免麦克风回采。'),
      failure && h('p',{className:'fo-alert fo-error'},failure),
      h('div',{className:'fo-monitor',role:'log'},
        !rows.length && h('p',{className:'fo-muted'},settings.sttProvider==='none'?'语音识别已关闭，请在「识别与合成」中开启。':view.phase==='未通话'?'在「语音频道」开始通话，说一句话后在这里查看结果。':'暂无匹配记录。说完后稍停，等待语音断句。'),
        rows.map(r=>h('article',{className:'fo-line '+r.kind,key:r.id},
          h('header',null,h('strong',null,r.kind==='in'?'识别 · '+r.name:r.name+' · 输出'),
            h('span',null,r.engine),r.audio && h('span',null,r.audio),r.ms!=null && h('span',null,r.ms+' ms'),
            h('span',null,r.state),
            r.replay && h('button',{type:'button',className:'fo-replay','aria-expanded':clip===r.replay,
              onClick:()=>setClip(clip===r.replay ? null : r.replay)},clip===r.replay?'关闭回放':'▶ 回放原声'),
            h('time',null,new Date(r.at).toLocaleTimeString('zh-CN',{hour12:false}))),
          r.text && h('p',null,r.text),
          r.replay && r.replay===clip && h(Replay,{clip,key:clip})))),
      h('p',{className:'fo-muted'},'只显示允许转写的成员。播报状态来自本机，不能确认对方实际听到的声音。清空显示不影响通话记录。'))
  }

  function Field({ label, hint, children }) {
    return h('div', { className: 'fo-field' }, h('label', null, label), hint ? h('small', null, hint) : null, children)
  }

  function Section({ title, description, children }) {
    return h('section', { className: 'fo-card' }, h('h2', null, title), description ? h('p', null, description) : null, children)
  }

  function Panel() {
    const [settings, setSettings] = React.useState(null)
    const [status, setStatus] = React.useState(null)
    const [busy, setBusy] = React.useState('')
    const [tab, setTab] = React.useState('账号连接')
    const [catalog, setCatalog] = React.useState(null)
    const [presets, setPresets] = React.useState([])
    const dirtyRef = React.useRef(false)
    const actionId = React.useRef(0)
    const CATALOG_KEY = 'foxy-oopz.catalog.v1'
    const [loginPhone, setLoginPhone] = React.useState('')
    const [loginPassword, setLoginPassword] = React.useState('')
    const [error, setError] = React.useState('')
    const [notice, setNotice] = React.useState('')

    const refresh = React.useCallback(async () => {
      try {
        const data = await request('/status')
        if (!dirtyRef.current) setSettings(data.settings)
        setStatus(data.status)
      } catch (err) { setError(err.message) }
    }, [])

    const loadPresets = React.useCallback(async () => {
      try {
        const data = await request('/presets')
        setPresets(Array.isArray(data.presets) ? data.presets : [])
      } catch (err) { setError(err.message) }
    }, [])

    React.useEffect(() => {
      const style = document.createElement('style')
      style.dataset.foxyOopz = 'true'
      style.textContent = css
      document.head.appendChild(style)
      try {
        window.localStorage.removeItem(CATALOG_KEY)
      } catch {}
      refresh()
      loadPresets()
      const unsubscribe = window.observePage('foxy-oopz', refresh, 4000)
      return () => { unsubscribe(); style.remove() }
    }, [refresh, loadPresets])

    const setField = (key, value) => {
      dirtyRef.current = true
      setSettings((prev) => ({ ...prev, [key]: value }))
    }
    async function passwordLogin() {
      if (dirtyRef.current) return setError('有未保存的设置，请先保存再切换账号')
      setBusy('login'); setError(''); setNotice('')
      try {
        const data = await request('/login/password', {
          method: 'POST',
          body: JSON.stringify({ phone: loginPhone, password: loginPassword }),
        })
        dirtyRef.current = false
        setStatus(data.status || status)
        setCatalog(null)
        await refresh()
        if (!data.status?.connected) setError(data.status?.lastError || '已登录，但尚未建立连接')
        else setNotice(`登录成功：${data.account?.personUid || ''}`)
        setLoginPassword('')
        setLoginPhone('')
      } catch (err) { setError(err.message) }
      finally { setBusy('') }
    }

    async function loadCatalog(areaId = settings?.voiceAreaId || '') {
      setBusy('catalog'); setError('')
      try {
        const data = await request('/voice/catalog', { method: 'POST', body: JSON.stringify({ areaId }) })
        setCatalog(data)

        if (data.areaId && data.areaId !== settings?.voiceAreaId) setField('voiceAreaId', data.areaId)
        const channels = (data.channels || []).filter((channel) =>
          String(channel.type).toUpperCase().includes('VOICE') || channel.type === 1)
        const current = settings?.voiceChannelId || ''
        if (current && !channels.some(channel => String(channel.id) === String(current))) {
          setField('voiceChannelId', '')
        }
      } catch (err) { setError(err.message) }
      finally { setBusy('') }
    }
    async function save() {
      setBusy('save'); setError(''); setNotice('')
      try {
        const data = await request('/settings', { method: 'POST', body: JSON.stringify(settings) })
        dirtyRef.current = false
        setSettings(data.settings); setStatus(data.status); setNotice(data.settings.enabled && !data.status.connected ? '已保存，连接未成功，请检查状态' : '设置已保存')
      } catch (err) { setError(err.message) } finally { setBusy('') }
    }
    async function action(name, path, body) {
      if (dirtyRef.current && ['start','call','tts'].includes(name)) return setError('请先保存改动，再执行此操作')
      const id = ++actionId.current
      setBusy(name); setError(''); setNotice('')
      try {
        const data = await request(path, { method: 'POST', body: JSON.stringify(body || {}) })
        if (id !== actionId.current) return
        if (name === 'logout') { dirtyRef.current = false; setCatalog(null); window.localStorage.removeItem(CATALOG_KEY); await refresh() }
        if (data.status) setStatus(data.status)
        if (data.voice?.audio === false) setNotice(data.voice.warning || data.voice.note || '已进入语音频道，但未建立音频')
        else setNotice(name === 'start' ? '已连接 OOPZ' : name === 'stop' ? '已断开 OOPZ' : name === 'logout' ? '已退出 OOPZ 登录' : name === 'end' ? ['已退出语音频道',data.memoryState].filter(Boolean).join(' · ') : name === 'tts' ? 'TTS 已播放' : '操作完成')
      } catch (err) {
        if (id === actionId.current) setError(err.message)
      } finally {
        if (id === actionId.current) setBusy('')
      }
    }

    if (!settings) return h('div', { className: 'fo-page' }, error ? h('p', { className: 'fo-alert fo-error' }, error) : '加载中…')

    const presetOptions = [...presets]
    if (settings.memoryPresetId && !presetOptions.some((preset) => preset.id === settings.memoryPresetId)) {
      presetOptions.push({ id: settings.memoryPresetId, label: `${settings.memoryPresetId}（当前）` })
    }

    return h('div', { className: 'fo-page' },
      h('header', { className: 'fo-head' },
        h('div', null,
          h('p', { className: 'fo-eyebrow' }, ''),
          h('h1', null, 'OOPZ 语音'),
          h('p', null, '连接账号后，选择语音频道与回复方式。'),
        ),
        h('span', { className: 'fo-badge' }, status?.connected ? '已连接 · ' + (settings.personUid || 'OOPZ') : status?.starting ? '连接中' : status?.running ? '正在重连' : '未连接'),
      ),
      error ? h('p', { className: 'fo-alert fo-error' }, error) : null,
      notice ? h('p', { className: 'fo-alert fo-ok' }, notice) : null,

      h('div', { className: 'workspace-tabs' },
        ...['账号连接', '语音频道', '识别与合成', '模型与记忆', '运行记录', '语音测试'].map(label =>
          h('button', { key: label, 'aria-pressed': tab === label, onClick: () => setTab(label) }, label)),
        h('button', { className: 'fo-btn primary', disabled: !!busy || !!status?.call || status?.joining || status?.ending || !dirtyRef.current, onClick: save }, busy === 'save' ? '保存中…' : dirtyRef.current ? '保存改动' : '保存设置'),
      ),
      status?.lastError && !error && h('p', { className: 'fo-alert fo-error' }, status.lastError),
      (status?.joining || busy === 'call') && h('div',{className:'call-live'},
        h('strong',null,'正在加入语音频道…'),
        h('button',{className:'fo-btn danger',onClick:()=>action('end','/call/end')},'取消加入')),
      (status?.ending || busy === 'end') && h('div',{className:'call-live'},'正在结束通话并保存记录…'),
      status?.call && busy !== 'end' && h('div', { className: 'call-live' },
        h('strong', null, status.call.audio ? '语音已连接' : '音频断开，正在尝试恢复'),
        h('span', null, status.channel),
        h('span', null, '已通话 ' + Math.max(0,Math.floor((Date.now() - Date.parse(status.call.startedAt))/60000)) + ' / ' + (status.settings?.maxCallMinutes || settings.maxCallMinutes) + ' 分钟'),
        h('button', { className: 'fo-btn danger', disabled: busy === 'end', onClick: () => action('end', '/call/end') }, '结束通话')),
      tab === '语音测试' && h(VoiceMonitor,{settings}),
      tab === '账号连接' && h(Section, { title: '登录 OOPZ', description: '手机号和密码仅供本次登录使用。也可以展开下方选项，填写已有凭据。' },
        h('div', { className: 'fo-grid' },
          h(Field, { label: '手机号', hint: '仅用于本次登录，不会保存' }, h('input', { value: loginPhone, onChange: (e) => setLoginPhone(e.target.value) })),
          h(Field, { label: '密码', hint: '仅用于本次登录，不会保存' }, h('input', { type: 'password', value: loginPassword, onChange: (e) => setLoginPassword(e.target.value) })),
        ),
        h('div', { className: 'fo-actions' },
          h('button', { className: 'fo-btn primary', disabled: !!busy || !!status?.call || !loginPhone || !loginPassword, onClick: passwordLogin }, busy === 'login' ? '登录中…' : '登录并连接'),
          h('button', { className: 'fo-btn', disabled: !!busy, onClick: () => window.open('https://web.oopz.cn/#/login', '_blank') }, '打开 OOPZ 网页'),
        ),
        h('details', { className: 'credential-details' },
          h('summary', null, '手动配置连接凭据'),
          h('div', { className: 'fo-grid' },
          h(Field, { label: 'Device ID', hint: 'OOPZ_DEVICE_ID' }, h('input', { value: settings.deviceId || '', onChange: (e) => setField('deviceId', e.target.value) })),
          h(Field, { label: 'Person UID', hint: '机器人账号 UID' }, h('input', { value: settings.personUid || '', onChange: (e) => setField('personUid', e.target.value) })),
          h(Field, { label: 'JWT Token', hint: settings.jwtTokenSet ? '已保存；留空表示不修改' : 'OOPZ_JWT_TOKEN' }, h('input', { type: 'password', value: settings.jwtToken || '', placeholder: settings.jwtTokenSet ? '已保存，留空不修改' : '', onChange: (e) => setField('jwtToken', e.target.value) })),
          h(Field, { label: 'Private Key', hint: settings.privateKeySet ? '已保存；留空表示不修改' : 'PKCS8 PEM，换行可用 \\n' }, h('textarea', { rows: 4, value: settings.privateKey || '', placeholder: settings.privateKeySet ? '已保存，留空不修改' : '-----BEGIN PRIVATE KEY-----\\n...', onChange: (e) => setField('privateKey', e.target.value) })),
          ),
        ),
        h(Toggle, { checked: settings.enabled, onChange: (v) => setField('enabled', v), label: '启动 Foxy 时自动连接', hint: '保存后自动连接；关闭不会删除凭据。' }),
        h('div', { className: 'fo-actions' },
          h('button', { className: 'fo-btn', disabled: !!busy || status?.connected || status?.starting, onClick: () => action('start', '/start') }, '连接'),
          h('button', { className: 'fo-btn danger', disabled: (!status?.running && !status?.starting && busy !== 'start') || busy === 'stop', onClick: () => action('stop', '/stop') }, '断开 OOPZ'),
          h('button', { className: 'fo-btn danger', disabled: !!busy, onClick: () => { if (window.confirm('退出登录会清除本机账号凭据、频道选择并关闭自动连接。模型设置、成员名单和通话记录会保留。继续？')) action('logout', '/logout') } }, '退出登录'),
        ),
      ),

      tab === '语音频道' && h(Section, { title: '频道与成员', description: '读取频道列表或手动输入分区与频道 ID。启用语音后保存，再开始通话。' },
        h('div', { className: 'fo-grid' },
          h(Field, { label: '语音 Area ID' }, h('input', { value: settings.voiceAreaId || '', onChange: (e) => setField('voiceAreaId', e.target.value) })),
          h(Field, { label: '语音 Channel ID' }, h('input', { value: settings.voiceChannelId || '', onChange: (e) => setField('voiceChannelId', e.target.value) })),
          h(Field, { label: '分区 / 频道', hint: '连接后从 OOPZ 实时读取；选择会自动填入上方 ID' },
            h('button', { className: 'fo-btn', disabled: !!busy || !status?.connected, onClick: () => loadCatalog() }, busy === 'catalog' ? '读取中…' : '读取分区/频道/成员')),
          catalog?.message ? h('p', { className: 'fo-alert fo-error' }, catalog.message) : null,
          catalog?.warnings?.length ? h('p', { className: 'fo-muted' }, catalog.warnings.join('；')) : null,
          catalog ? h(Field, { label: '已加入的分区' },
            h('select', { value: catalog.areaId || '', onChange: (e) => { setField('voiceAreaId', e.target.value); loadCatalog(e.target.value) } },
              (catalog.areas || []).map((area) => h('option', { value: area.id }, `${area.name || area.id}${Number.isFinite(Number(area.memberCount)) ? ` (${area.memberCount})` : ''}`)))) : null,
          catalog ? h(Field, { label: '语音频道' },
            h('select', { value: settings.voiceChannelId || '', onChange: (e) => setField('voiceChannelId', e.target.value) },
              h('option', { value: '' }, '请选择语音频道'),
              (catalog.channels || []).filter((channel) => String(channel.type).toUpperCase().includes('VOICE') || channel.type === 1).map((channel) => h('option', { value: channel.id }, `${channel.name || channel.id} · ${channel.group || ''}`)))) : null,
          catalog && (catalog.members || []).length ? h(Field, { label: '频道成员', hint: '下拉选择；Ctrl/⌘ 可多选，写入当前模式的名单' },
            h('select', {
              multiple: true,
              size: 6,
              value: Array.isArray(settings.listenUserIds) ? settings.listenUserIds : String(settings.listenUserIds || '').split(/[,，\s]+/),
              onChange: (e) => setField('listenUserIds', Array.from(e.target.selectedOptions).map((option) => option.value)),
            }, (catalog.members || []).map((member) => h('option', { value: member.uid }, `${member.name} · ${member.uid}`)))) : null,
          h(Field, { label: '监听模式' },
            h('select', { value: settings.listenMode || 'all', onChange: (e) => setField('listenMode', e.target.value) },
              h('option', { value: 'all' }, '所有人'),
              h('option', { value: 'allow' }, '仅名单内'),
              h('option', { value: 'deny' }, '名单外'),
            )),
          h(Field, { label: '允许/拒绝用户 ID', hint: '支持 OOPZ 账号 ID 或语音数字 ID，用逗号、空格分隔' }, h('input', { value: Array.isArray(settings.listenUserIds) ? settings.listenUserIds.join(', ') : settings.listenUserIds || '', onChange: (e) => setField('listenUserIds', e.target.value) })),
          h(Field, { label: '静音用户 ID', hint: '优先级最高' }, h('input', { value: Array.isArray(settings.muteUserIds) ? settings.muteUserIds.join(', ') : settings.muteUserIds || '', onChange: (e) => setField('muteUserIds', e.target.value) })),
        ),
        h(Toggle, { checked: settings.voiceEnabled, onChange: (v) => setField('voiceEnabled', v), label: '启用语音通话', hint: '可在识别与合成页配置唤醒词，或关闭自动回复。' }),
        h(Field, { label: '通话时限（分钟）', hint: '1 至 240 分钟，到时自动离开频道' },
          h('input', { type:'number', min:1, max:240, value: settings.maxCallMinutes ?? 60, onChange:e => setField('maxCallMinutes', e.target.value) })),
        h(Toggle, { checked: settings.autoJoinVoice, onChange: (v) => setField('autoJoinVoice', v), label: '连接后自动进入语音频道', hint: '使用上方语音 Area/Channel。' }),
        h('div', { className: 'fo-actions' },
          h('button', { className: 'fo-btn', disabled: !!busy || !status?.call, title: status?.call ? '' : '请先开始语音通话', onClick: () => action('tts', '/tts/test', { text: '你好，我是 Foxy。' }) }, '测试 TTS'),
          h('button', { className: 'fo-btn', disabled: !!busy || !!status?.call || status?.joining || status?.ending || !status?.connected || !settings.voiceEnabled || !settings.voiceAreaId || !settings.voiceChannelId, onClick: () => action('call', '/call/start', { area: settings.voiceAreaId, channel: settings.voiceChannelId }) }, '开始语音通话'),
        ),
        status?.call ? h('p', { className: 'fo-muted' }, `通话中：${status.call.id}（${status.call.startedAt}）`) : h('p', { className: 'fo-muted' }, '当前没有进行中的通话。'),
        status?.call?.warning && h('p', { className: 'fo-alert fo-error' }, status.call.warning),
        h(Field,{label:'成员称呼',hint:'每行填写 语音数字 ID=称呼，保存后用于区分转写与对话。不是声纹识别。'},
          h('textarea',{rows:2,placeholder:'123456=小明',value:settings.speakerNames || '',onChange:e=>setField('speakerNames',e.target.value)})),
        status?.call && h('p',{className:'fo-muted'},'Foxy · ' + (status.call.phase || '等待发言') + (status.call.focus ? ' · 正在与 ' + status.call.focus + ' 连续对话' : '')),
        status?.call && h('p', { className: 'fo-muted' }, '本次收到的语音数字 ID  ' + (status.call.speakerIds?.join('、') || '等待成员说话')),
        status?.call ? h(Field, { label: '实时转写', hint: '查看识别原文、唤醒结果和被打断的台词，请打开「语音测试」。' },
          (status.call.turns || []).length
            ? h('div', { className: 'fo-log' }, status.call.turns.map((turn, index) => h('div', { className: 'fo-row', key: `${turn.at || ''}-${index}` },
              h('small', null, `${turn.speaker || '未知'}${turn.source ? ` · ${turn.source}` : ''}`),
              h('div', null, turn.text || ''))))
            : h('p', { className: 'fo-muted' }, '等待语音…'))
          : null,
      ),

      tab === '识别与合成' && h(Section, { title: '识别与合成', description: '设置语音识别、唤醒条件和播报声音。' },
        h(Toggle, {checked:settings.replyEnabled, onChange:v=>setField('replyEnabled',v), label:'允许自动回复', hint:'关闭后仍可本地转写。通话记录会保存在这台电脑上。'}),
        h(window.SpeechCheck, { platform:'oopz', dirty:dirtyRef.current }),
        h(window.Voiceprints,{platform:'oopz',settings,onChange:v=>setField('voiceprintEnabled',v)}),
        h('div', { className: 'fo-grid' },
          !['none','windows'].includes(settings.sttProvider) && h(Field, { label: 'Python 路径' },
            h('input', {value:settings.sttPython || '', placeholder:'python', onChange:e=>setField('sttPython',e.target.value)})),
          h(Field, { label: 'FFmpeg 路径' },
            h('input', {value:settings.ffmpegPath || '', placeholder:'ffmpeg', onChange:e=>setField('ffmpegPath',e.target.value)})),
          h(Field, { label: '离线识别', hint: 'Qwen3-ASR 用 CPU 整句识别，响应稍慢，需安装到模型根目录的 qwen3 子目录。自动模式优先使用 SenseVoice，否则使用 Windows。' },
            h('select', { value: settings.sttProvider || 'auto', onChange: (e) => setField('sttProvider', e.target.value) },
              h('option', { value: 'auto' }, '自动选择'),
              h('option', { value: 'windows' }, 'Windows 中文'),
              h('option', { value: 'qwen3' }, '本地 Qwen3-ASR · 0.6B'),
              h('option', { value: 'sensevoice' }, '本地 SenseVoice'),
              h('option', { value: 'none' }, '关闭'),
            )),
          !['none','windows'].includes(settings.sttProvider) && h(Field, { label: '本地模型根目录', hint: '留空使用 data/home/speech-to-text/sensevoice/models/sensevoice-onnx' },
            h('input', { value: settings.sttModelDir || '', onChange: (e) => setField('sttModelDir', e.target.value) })),
          h(Field, { label: '语音回复模式', hint: settings.replyMode === 'natural' ? '把可听成员的转写交给模型判断是否接话，会增加接口用量' : settings.replyMode === 'all' ? '所有允许的成员都可直接对话，无需唤醒' : '使用已配置的对话模型' },
            h('select', { value: settings.replyMode || 'trigger', onChange: (e) => setField('replyMode', e.target.value) },
              h('option', { value: 'off' }, '不自动回复'),
              h('option', { value: 'trigger' }, '唤醒后连续对话'),
              h('option', { value: 'natural' }, '自然参与（模型判断）'),
              h('option', { value: 'all' }, '每条都回'),
            )),
          ['trigger','natural'].includes(settings.replyMode) && h(Field, { label: '唤醒词', hint: '逗号或空格分隔。连续对话模式留空将不会唤醒' },
            h('input', { value: Array.isArray(settings.triggerWords) ? settings.triggerWords.join(', ') : settings.triggerWords || '', onChange: (e) => setField('triggerWords', e.target.value) })),
          ['trigger','natural'].includes(settings.replyMode) && h(Toggle, { label: 'Foxy 近音唤醒', checked:settings.fuzzyWake, onChange:v=>setField('fuzzyWake',v), hint:'唤醒词含 Foxy 时也接受 Fox、福克西、福西、小狐狸等说法' }),
          ['trigger','natural'].includes(settings.replyMode) && h(Field, { label: '连续对话（秒）', hint:'唤醒后同一成员可直接追问，0 表示不延续' },
            h('input',{type:'number', min:0,max:120,value:settings.followupSeconds ?? 25,onChange:e=>setField('followupSeconds',e.target.value)})),
          h(Toggle, {label:'允许插话打断', checked:settings.interruptible,onChange:v=>setField('interruptible',v),hint:'检测到对话成员重新开口时停止当前回复。外放回声导致误停时可关闭'}),
          h(Field, { label: '回复间隔（毫秒）', hint:'间隔内的新发言会合并处理，建议 1500' },
            h('input', { type: 'number', min: 1000, max: 120000, step: 500, value: settings.replyCooldownMs || 1500, onChange: (e) => setField('replyCooldownMs', e.target.value) })),
          h(Field, { label: '静音断句（毫秒）', hint: '说完后静音多久算一整句；建议 700–1200' },
            h('input', { type: 'number', min: 300, max: 5000, step: 100, value: settings.vadSilenceMs || 900, onChange: (e) => setField('vadSilenceMs', Number(e.target.value) || 900) })),
          h(Field, { label: '最短语音（毫秒）', hint: '短句容易漏听可试 200 毫秒，噪声多时调高' },
            h('input', { type: 'number', min: 150, max: 3000, step: 50, value: settings.vadMinSpeechMs || 300, onChange: (e) => setField('vadMinSpeechMs', Number(e.target.value) || 300) })),
          h(Field, { label: '最长整句（毫秒）', hint: '超过则强制切段，避免一直不说' },
            h('input', { type: 'number', min: 3000, max: 60000, step: 1000, value: settings.vadMaxUtteranceMs || 15000, onChange: (e) => setField('vadMaxUtteranceMs', Number(e.target.value) || 15000) })),
          h(Field, { label: '语音阈值 RMS', hint: '默认 0.008，轻声说话可试 0.003，环境嘈杂可调高' },
            h('input', { type: 'number', min: 0.001, max: 0.1, step: 0.001, value: settings.vadThreshold || 0.008, onChange: (e) => setField('vadThreshold', Number(e.target.value) || 0.008) })),
          h(Field, { label: 'TTS 适配器' },
            h('select', { value: settings.ttsProvider || 'windows-sapi', onChange: (e) => setField('ttsProvider', e.target.value) },
              h('option', { value: 'windows-sapi' }, 'Windows SAPI（本机）'),
              h('option', { value: 'azure' }, 'Azure AI 语音'),
              h('option', { value: 'edge-tts' }, 'Edge TTS'),
              h('option', { value: 'gpt-sovits' }, 'GPT-SoVITS'),
              h('option', { value: 'none' }, '关闭'),
            )),
          settings.ttsProvider === 'azure' && h(React.Fragment, null,
            h(Field, { label: 'Azure 区域', hint: '填写语音资源的区域代码' },
              h('input', { value: settings.azureRegion, placeholder:'eastasia', onChange:e=>setField('azureRegion',e.target.value) })),
            h(Field, { label: 'Azure 语音密钥', hint: '合成时将回复文本发送到 Azure，按用量计费' },
              h('input', { type:'password', autoComplete:'new-password', value:settings.azureKey || '', placeholder:settings.azureKeySet ? '已保存，留空不修改' : '输入语音资源密钥', onChange:e=>setField('azureKey',e.target.value) })),
            h(Field, { label: 'Azure 音色' },
              h('input', { value:settings.azureVoice, placeholder:'zh-CN-XiaomoNeural', onChange:e=>setField('azureVoice',e.target.value) })),
            h(Field, { label: '默认风格', hint:'可用风格取决于音色' },
              h('select', {value:settings.azureStyle, onChange:e=>setField('azureStyle',e.target.value)},
                ...Object.entries({ general:'自然', cheerful:'开心', gentle:'温柔', affectionate:'亲切', embarrassed:'害羞', sad:'伤心', angry:'生气', serious:'严肃' })
                  .map(([value,label])=>h('option',{key:value,value},label)))),
            h(Field,{label:'角色', hint:'选填，例如 Boy。自然风格下不指定角色'},
              h('input',{value:settings.azureRole, placeholder:'使用音色默认角色',onChange:e=>setField('azureRole',e.target.value)})),
            ...[['azureDegree','风格强度',0.5,2,0.1],['azurePitch','音调 (%)',-50,50,1],['azureRate','语速 (%)',-50,50,1],['azureVolume','音量 (%)',-50,50,1]]
              .map(([key,label,min,max,step])=>h(Field,{key,label},
                h('input',{type:'number',min,max,step,value:settings[key],onChange:e=>setField(key,e.target.value)}))),
            h(Toggle,{label:'自动识别情绪',hint:'根据回复中的关键词选择风格，未命中时沿用默认风格',checked:settings.azureAutoEmotion,onChange:v=>setField('azureAutoEmotion',v)}),
          ),
          ['windows-sapi','edge-tts'].includes(settings.ttsProvider) && h(Field, { label: 'TTS Voice ID', hint: settings.ttsProvider === 'edge-tts' ? 'Edge TTS 音色名称' : 'Windows SAPI 的 Voice ID' }, h('input', { value: settings.ttsVoice || '', onChange: (e) => setField('ttsVoice', e.target.value) })),
          settings.ttsProvider === 'gpt-sovits' && h(Field, { label: 'GPT-SoVITS URL' }, h('input', { value: settings.gptSovitsUrl || '', onChange: (e) => setField('gptSovitsUrl', e.target.value) })),
          h(Field, { label: 'OOPZ 语音侧车 URL', hint: '留空使用本机 127.0.0.1:7899，地址必须可信' }, h('input', { value: settings.sidecarUrl || '', onChange: (e) => setField('sidecarUrl', e.target.value) })),
          h(Field, { label: 'Agora App ID', hint: '留空使用 OOPZ 默认 App ID；侧车用' }, h('input', { value: settings.agoraAppId || '', onChange: (e) => setField('agoraAppId', e.target.value) })),
          h(Toggle, { checked: settings.autoStartSidecar !== false, onChange: (v) => setField('autoStartSidecar', v), label: '自动启动本地语音侧车', hint: '仅 sidecarUrl 指向 127.0.0.1/localhost 时生效；需要 sidecar 依赖已安装。' }),
        ),
      ),
      tab === '模型与记忆' && h(Section, { title: '模型与记忆', description: '设置对话接口和通话结束后的记忆归档。' },
        h('div', { className: 'fo-grid' },
          h(Field, { label: 'Base URL' }, h('input', { value: settings.llmBaseUrl || '', onChange: (e) => setField('llmBaseUrl', e.target.value) })),
          h(Field, { label: '模型名' }, h('input', { value: settings.llmModel || '', onChange: (e) => setField('llmModel', e.target.value) })),
          h(Field, { label: 'API Key', hint: settings.llmApiKeySet ? '已保存；留空表示不修改' : '只保存在本机' }, h('input', { type: 'password', value: settings.llmApiKey || '', placeholder: settings.llmApiKeySet ? '已保存，留空不修改' : 'sk-...', onChange: (e) => setField('llmApiKey', e.target.value) })),
          h(Field, { label: '语音角色', hint: '此角色也用于保存通话摘要。' },
            h('select', { value: settings.memoryPresetId || '', onChange: (e) => setField('memoryPresetId', e.target.value) },
              h('option', { value: '' }, '默认 foxy3'),
              presetOptions.map((preset) => h('option', { key: preset.id, value: preset.id }, preset.label || preset.id)))),
          h(Field, { label: '记忆归属', hint: '本地按角色归属，LivingMemory 使用长期记忆页链接的 Koishi 预设。' },
            h('p', { className: 'fo-muted' }, status?.linkedMemoryPreset ? 'Koishi · ' + status.linkedMemoryPreset : '本地 · ' + (settings.memoryPresetId || 'foxy3'))),
        ),
        h(Field, { label: '系统提示词（附加）', hint: '追加在 persona 后；不会替代 Foxy 预设。' },
          h('textarea', { rows: 5, value: settings.systemPrompt || '', onChange: (e) => setField('systemPrompt', e.target.value) })),
        h(Toggle, { checked: settings.enableMemory, onChange: (v) => setField('enableMemory', v), label: '写入 OOPZ 长期记忆', hint: '正常结束时写入生成的通话摘要，文字回复成功后保存双方发言。连接 Koishi 时写入共享库。关闭后仍保留本地通话记录。' }),
        h(Toggle, { checked: settings.recallMemory, onChange: (v) => setField('recallMemory', v), label: '召回同频道记忆', hint: '语音和文字分别检索同一分区与频道的活跃记忆，作为回复背景。不读取桌面私聊或其他频道。' }),
      ),

      tab === '运行记录' && h(Section, { title: '运行状态', description: 'OOPZ 连接、最近消息与通话记录。' },
        h('div', { className: 'fo-grid' },
          h(Field, { label: '连接' }, h('p', { className: 'fo-muted' }, status?.connected ? '已连接' : status?.starting ? '连接中' : status?.running ? '正在重连' : '未连接')),
          h(Field, { label: '最近错误' }, h('p', { className: 'fo-muted' }, status?.lastError || '无')),
        ),
        h('div', { className: 'fo-log' },
          (status?.history || []).length
            ? status.history.map((row, index) => h('div', { className: 'fo-row', key: index }, h('small', null, new Date(row.at).toLocaleString()), h('div', null, row.text)))
            : h('p', { className: 'fo-muted' }, '暂无消息记录。'),
        ),
        (status?.calls || []).length
          ? h('div', { className: 'fo-log' }, status.calls.map((row) => h('div', { className: 'fo-row', key: row.callId },
              h('small', null, `${row.startedAt} · ${row.turns} 轮`),
              h('div', null, row.summary || '未生成摘要'),
            )))
          : null,
      ),
    )
  }

  window.__FOXY_CONSOLE__.pages.push({ id: PANEL_ID, label: 'OOPZ', order: 16, Component: Panel })
})()
