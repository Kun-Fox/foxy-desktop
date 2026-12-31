(() => {
  'use strict'
  const React = window.React
  const h = React.createElement
  const { useCallback, useEffect, useRef, useState } = React

  const API = '/api/foxy-memory'
  const PANEL_ID = 'foxy-memory'


  const LABEL = '长期记忆'

  async function request(path, options = {}) {
    const response = await fetch(API + path, {
      ...options,
      headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    })
    let body = {}
    try {
      body = await response.json()
    } catch {}
    if (!response.ok || body.ok === false) throw new Error(body.error || `HTTP ${response.status}`)
    return body
  }

  function formatTime(value) {
    if (!value) return '未知时间'
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return String(value)
    return date.toLocaleString('zh-CN', { hour12: false })
  }

  function platformLabel(value) {
    const platform = String(value || 'desktop').toLowerCase()
    if (platform === 'qq') return 'QQ'
    if (platform === 'oopz') return 'OOPZ'
    if (platform === 'weibo') return '微博'
    if (platform === 'bilibili') return 'B站'
    if (platform === 'desktop') return 'Foxy 桌面版'
    return platform || '未知'
  }

  function MemoryIcon({ size = 18 }) {
    return h(
      'svg',
      {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('path', { d: 'M9 4.5a3 3 0 0 0-3 3v1a3 3 0 0 0-1 5.7A3 3 0 0 0 8 19a3 3 0 0 0 4 1V4.5A3 3 0 0 0 9 4.5Z' }),
      h('path', { d: 'M15 4.5a3 3 0 0 1 3 3v1a3 3 0 0 1 1 5.7A3 3 0 0 1 16 19a3 3 0 0 1-4 1' }),
    )
  }

  function Badge({ children }) {
    return h('span', { className: 'fm-badge' }, children)
  }

  function Panel() {
    const [items, setItems] = useState([])
    const [stats, setStats] = useState({})
    const [query, setQuery] = useState('')
    const [platform, setPlatform] = useState('')
    const [status, setStatus] = useState('active')
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [presets, setPresets] = useState([])
    const [presetId, setPresetId] = useState('')
    const [presetBusy, setPresetBusy] = useState(false)
    const [syncBusy, setSyncBusy] = useState(false)

    const [page,setPage] = useState(1)
    const [matched,setMatched] = useState(0)
    const [fallback,setFallback] = useState(false)
    const sequence = useRef(0)
    const pageSize = 50
    const load = useCallback(async (silent = false) => {
      const id = ++sequence.current
      if (!silent) setLoading(true)
      setError('')
      try {
        const params = new URLSearchParams({status,pageSize,page})
        if (platform) params.set('platform', platform)
        if (query.trim()) params.set('keyword',query.trim())
        const result = await request('/list?' + params)
        if (id !== sequence.current) return
        const count = result.total || 0
        setMatched(count)
        setFallback(!!result.fallback)
        setItems(result.items || [])
        setStats(result.stats || {})
        if (page > 1 && !result.items?.length) setPage(Math.max(1,Math.ceil(count/pageSize)))
      } catch (cause) {
        if (id === sequence.current) setError(cause.message || String(cause))
      } finally {
        if (id === sequence.current) setLoading(false)
      }
    }, [platform, query, status, page])

    const loadPresets = useCallback(async () => {
      try {
        const data = await request('/presets')
        setPresets(Array.isArray(data.presets) ? data.presets : [])
        setPresetId(data.currentPreset || data.presets?.[0] || '')
      } catch {
        setPresets([])
        setPresetId('')
      }
    }, [])

    useEffect(() => {
      if (stats.provider === 'livingmemory') void loadPresets()
    }, [stats.provider, loadPresets])

    useEffect(() => {
      const timer = setTimeout(() => void load(),query.trim() ? 280 : 0)
      const stop = window.observePage('foxy-memory', () => {
        if (!query.trim() && page === 1) void load(true)
      },15000)
      return () => { clearTimeout(timer); stop(); sequence.current++ }
    },[load])

    const linkPreset = async () => {
      if (!presetId) return
      setPresetBusy(true)
      setError('')
      setNotice('')
      try {
        const data = await request('/presets/link', {
          method: 'POST',
          body: JSON.stringify({ presetId }),
        })
        setNotice(`已链接 Koishi 记忆预设：${data.presetId}`)
        await load()
        await loadPresets()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setPresetBusy(false)
      }
    }

    const syncNow = async () => {
      setSyncBusy(true)
      setError('')
      setNotice('')
      try {
        const data = await request('/sync', { method: 'POST' })
        setNotice(`已同步 Koishi 记忆：${data.total ?? 0} 条`)
        await load()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setSyncBusy(false)
      }
    }

    const archive = async (item) => {
      if (!item?.id) return
      if (!window.confirm('归档这条记忆？归档后默认列表不再显示。')) return
      try {
        await request('/archive', {
          method: 'POST',
          body: JSON.stringify({ id:item.id, provider:stats.provider, presetId:stats.bridgePresetId }),
        })
        setNotice('已归档')
        await load()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    }

    const platforms = stats.platforms || stats.byPlatform || {}
    const total = stats.total ?? stats.count ?? items.length

    return h(
      'div',
      { className: 'fm-page' },
      h(
        'header',
        { className: 'fm-header' },
        h(
          'div',
          null,
          h('p', { className: 'fm-eyebrow' }, ''),
          h('h1', null, '长期记忆'),
          h('p', { className: 'fm-subtitle' }, '可按来源检索和归档记忆。首页每 15 秒刷新一次，搜索或翻页时暂停。'),
        ),
        h(
          'div',
          { className: 'fm-header-actions' },
          h('span', { className: 'fm-sync' }, stats.syncedAt
            ? `已同步 ${formatTime(stats.syncedAt)}`
            : stats.provider === 'livingmemory' ? (loading ? '同步中…' : '等待同步') : '本地记忆'),
          stats.provider === 'livingmemory' && h('button', { type: 'button', className: 'fm-button', onClick: syncNow, disabled: syncBusy }, syncBusy ? '同步中…' : '立即同步'),
          h('button', { type: 'button', className: 'fm-button', onClick: () => void load(), disabled: loading }, loading ? '刷新中…' : '刷新'),
        ),
      ),
      error ? h('div', { className: 'fm-alert fm-alert-error' }, error) : null,
      !error && stats.lastSyncError ? h('div', { className: 'fm-alert fm-alert-error' }, `同步失败：${stats.lastSyncError}`) : null,
      notice ? h('div', { className: 'fm-alert' }, notice) : null,
      h(
        'section',
        { className: 'fm-stats' },
        h('div', { className: 'fm-stat' }, h('span', null, stats.provider === 'livingmemory' ? '活跃记忆' : '记忆总数'), h('strong', null, total)),
        h('div', { className: 'fm-stat' }, h('span', null, '待写入'), h('strong', null, stats.pending || 0)),
        h('div', { className: 'fm-stat' }, h('span', null, '来源平台'), h('strong', null, Object.keys(platforms).length)),
        h('div', { className: 'fm-stat' }, h('span', null, '存储方式'), h('strong', null, stats.provider === 'livingmemory' ? 'LivingMemory' : '本地存储')),
      ),
      stats.provider === 'livingmemory' && h(
        'section',
        { className: 'fm-toolbar' },
        h('strong', { style: { fontSize: '12px' } }, 'Koishi 记忆预设'),
        h(
          'select',
          {
            className: 'fm-input',
            value: presetId,
            onChange: (event) => setPresetId(event.target.value),
          },
          presets.length === 0 ? h('option', { value: '' }, '没有读取到预设') : null,
          presets.map((preset) => h('option', { key: preset, value: preset }, preset)),
        ),
        h('button', { type: 'button', className: 'fm-button', onClick: linkPreset, disabled: presetBusy || !presetId }, presetBusy ? '链接中…' : '链接此预设'),
        h('span', { style: { color: 'var(--dsw-alias-label-tertiary, #6b7280)', fontSize: '11px' } }, `当前：${stats.bridgePresetId || '未链接'}`),
      ),
      h(
        'section',
        { className: 'fm-toolbar' },
        h('input', {
          className: 'fm-input fm-search',
          value: query,
          placeholder: '搜索内容、说话人或关键词…',
          onChange: (event) => { setPage(1); setQuery(event.target.value) },
          onKeyDown: (event) => {
            if (event.key === 'Enter') void load()
          },
        }),
        h(
          'select',
          {
            className: 'fm-input',
            value: platform,
            onChange: (event) => { setPage(1); setPlatform(event.target.value) },
          },
          h('option', { value: '' }, '全部平台'),
          ...Array.from(new Set(['oopz','qq','weibo','bilibili','desktop',...Object.keys(platforms).filter(k=>k!=='dsh')])).map((key) =>
            h('option', { key, value: key }, platformLabel(key)),
          ),
        ),
        h(
          'select',
          {
            className: 'fm-input',
            value: status,
            onChange: (event) => { setPage(1); setStatus(event.target.value) },
          },
          h('option', { value: 'active' }, '活跃'),
          h('option', { value: '*' }, '全部状态'),
          h('option', { value: 'archived' }, '已归档'),
        ),
        h('button', { type: 'button', className: 'fm-button', onClick: () => void load(), disabled: loading }, '查询'),
      ),
      h('div',{className:'fm-toolbar'},
        h('span',{className:'fm-sync'},(platform ? platformLabel(platform) : '全部平台') + ' · ' + matched + ' 条 · ' + page + ' / ' + Math.max(1,Math.ceil(matched/pageSize)) + ' 页'),
        matched > pageSize && h('button',{className:'fm-button',disabled:loading || page===1,onClick:()=>setPage(page-1)},'上一页'),
        matched > pageSize && h('button',{className:'fm-button',disabled:loading || page*pageSize>=matched,onClick:()=>setPage(page+1)},'下一页')),
      h(
        'section',
        { className: 'fm-list' },
        items.length === 0
          ? h('div', { className: 'fm-empty' }, loading ? '读取中…' : '没有匹配的记忆。')
          : items.map((item) =>
              h(
                'article',
                { className: 'fm-card', key: String(item.id || `${item.createdAt}-${item.content}`) },
                h(
                  'div',
                  { className: 'fm-card-head' },
                  h('div', null, h('strong', null, item.speaker || item.role || 'Foxy'), h('span', { className: 'fm-time' }, formatTime(item.createdAt))),
                  h('div', { className: 'fm-card-badges' }, h(Badge, null, item.platform === 'oopz' ? (item.sourceConversationId?.startsWith('oopz:oopz_voice:') || item.sourceLabel === 'OOPZ 语音' ? 'OOPZ 语音' : item.sourceConversationId?.startsWith('oopz:oopz_text:') ? 'OOPZ 文字' : 'OOPZ') : platformLabel(item.platform || item.sourceLabel)), item.status ? h(Badge, null, ({active:'活跃',archived:'已归档'})[item.status] || item.status) : null),
                ),
                h('p', { className: 'fm-content' }, item.content || item.summary || '（无内容）'),
                item.keywords?.length ? h('div', { className: 'fm-keywords' }, item.keywords.map((word) => h('span', { key: word }, word))) : null,
                h(
                  'div',
                  { className: 'fm-card-foot' },
                  h('span', null, item.presetId || 'foxy3'),
                  !fallback && item.id && item.status === 'active' ? h('button', { type: 'button', className: 'fm-link', onClick: () => archive(item) }, '归档') : null,
                ),
              ),
            ),
      ),
    )
  }

  const CSS = `
  .fm-page { height: 100%; overflow: auto; box-sizing: border-box; padding: 28px clamp(20px, 4vw, 56px) 48px; color: var(--dsw-alias-label-primary, #111827); background: var(--dsw-alias-bg-base, #fff); }
  .fm-header { display: flex; justify-content: space-between; gap: 24px; align-items: flex-start; margin-bottom: 20px; }
  .fm-eyebrow { margin: 0 0 8px; color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 10px; font-weight: 700; letter-spacing: .16em; }
  .fm-header h1 { margin: 0; font-size: 24px; line-height: 1.25; letter-spacing: -.02em; }
  .fm-subtitle { max-width: 660px; margin: 7px 0 0; color: var(--dsw-alias-label-secondary, #6b7280); font-size: 12px; line-height: 1.65; }
  .fm-header-actions { display: flex; gap: 8px; align-items: center; }
  .fm-sync { color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 11px; white-space: nowrap; }
  .fm-button { border: 1px solid var(--dsw-alias-bg-layer-3, #e5e7eb); background: var(--dsw-alias-bg-layer-2, #f8fafc); color: inherit; border-radius: 7px; padding: 8px 13px; font-size: 12px; cursor: pointer; }
  .fm-button:hover { background: var(--dsw-alias-interactive-bg-hover, #f1f5f9); }
  .fm-button:disabled { opacity: .55; cursor: default; }
  .fm-alert { margin: 0 0 14px; padding: 9px 12px; border-radius: 7px; border: 1px solid #b7d7c0; background: rgba(47,125,74,.08); color: #2f6b42; font-size: 12px; }
  .fm-alert-error { border-color: #e6b8b5; background: rgba(180,50,40,.06); color: #a33; }
  .fm-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 16px; }
  .fm-stat { border: 1px solid var(--dsw-alias-bg-layer-3, #e5e7eb); border-radius: 10px; padding: 12px 14px; background: var(--dsw-alias-bg-layer-2, #f8fafc); }
  .fm-stat span { display: block; color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 10px; }
  .fm-stat strong { display: block; margin-top: 5px; font-size: 18px; }
  .fm-toolbar { display: flex; gap: 9px; flex-wrap: wrap; align-items: center; margin-bottom: 14px; }
  .fm-input { min-height: 34px; border: 1px solid var(--dsw-alias-bg-layer-3, #e5e7eb); border-radius: 7px; background: var(--dsw-alias-bg-layer-2, #f8fafc); color: inherit; padding: 7px 10px; font-size: 12px; box-sizing: border-box; }
  .fm-search { flex: 1 1 280px; }
  .fm-list { display: flex; flex-direction: column; gap: 9px; }
  .fm-card { border: 1px solid var(--dsw-alias-bg-layer-3, #e5e7eb); border-radius: 10px; padding: 13px 15px; background: var(--dsw-alias-bg-layer-2, #f8fafc); }
  .fm-card-head { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; }
  .fm-card-head strong { font-size: 12px; }
  .fm-time { margin-left: 8px; color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 10px; }
  .fm-card-badges { display: flex; gap: 5px; flex-wrap: wrap; }
  .fm-badge { border-radius: 999px; padding: 2px 8px; background: var(--dsw-alias-bg-layer-4, rgba(128,128,128,.12)); color: var(--dsw-alias-label-secondary, #6b7280); font-size: 10px; white-space: nowrap; }
  .fm-content { margin: 9px 0 0; color: var(--dsw-alias-label-primary, #111827); font-size: 12px; line-height: 1.7; white-space: pre-wrap; word-break: break-word; }
  .fm-keywords { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 8px; }
  .fm-keywords span { color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 10px; }
  .fm-card-foot { display: flex; justify-content: space-between; align-items: center; margin-top: 10px; padding-top: 9px; border-top: 1px dashed var(--dsw-alias-bg-layer-3, #e5e7eb); color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 10px; }
  .fm-link { border: 0; background: transparent; color: #a33; cursor: pointer; font-size: 10px; padding: 0; }
  .fm-empty { padding: 42px 16px; text-align: center; color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 12px; border: 1px dashed var(--dsw-alias-bg-layer-3, #e5e7eb); border-radius: 10px; }
  @media (max-width: 720px) { .fm-page { padding: 20px 16px 32px; } .fm-header { flex-direction: column; } .fm-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  `

  const style = document.createElement('style')
  style.textContent = CSS
  document.head.appendChild(style)
  window.__FOXY_CONSOLE__.pages.push({ id: PANEL_ID, label: '记忆', order: 15, Component: Panel })
})()
