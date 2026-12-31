(function () {
  'use strict'

  const $ = (selector) => document.querySelector(selector)
  const state = {
    messages: [],
    settings: null,
    busy: false,
    consoleMounted: false,
  }

  function el(tag, className, text) {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text != null) node.textContent = text
    return node
  }

  async function api(pathname, options) {
    const response = await fetch(pathname, Object.assign({ headers: { 'content-type': 'application/json' } }, options || {}))
    let data = null
    try { data = await response.json() } catch {}
    if (!response.ok || (data && data.ok === false)) {
      const error = new Error((data && data.error) || ('HTTP ' + response.status))
      error.status = response.status
      throw error
    }
    return data
  }

  function setStatus(text, isError) {
    const node = $('#chat-status')
    if (!node) return
    node.textContent = text || ''
    node.style.color = isError ? '#e08c86' : '#9aa0aa'
  }

  const drafts = new Map()
  const sources = { chat:'对话设置', 'foxy-bili':'哔哩哔哩', 'foxy-weibo':'微博', 'foxy-oopz':'OOPZ' }
  function resizeInput() {
    const input = $('#chat-input')
    input.style.height = 'auto'
    input.style.height = Math.min(160, input.scrollHeight + 2) + 'px'
  }

  function updateSessions(data) {
    const select = $('#chat-session')
    if (state.activeId !== data.activeId) {
      if (state.activeId) drafts.set(state.activeId, $('#chat-input').value)
      $('#chat-input').value = drafts.get(data.activeId) || ''
      resizeInput()
    }
    state.activeId = data.activeId
    state.presetId = data.presetId
    select.replaceChildren(...data.sessions.map(item => new Option(item.title, item.id)))
    select.value = state.activeId
  }

  async function changeSession(body) {
    if (state.busy || state.switching) return
    state.switching = true
    setBusy(false)
    try {
      const data = await api('/api/foxy-desktop/chat/session', { method:'POST', body:JSON.stringify(body) })
      state.messages = data.messages
      state.settings = data.settings
      updateSessions(data)
      updateBadge()
      renderMessages()
      setStatus('')
    } catch (error) {
      $('#chat-session').value = state.activeId
      setStatus(error.message, true)
    } finally {
      state.switching = false
      setBusy(false)
      $('#chat-input').focus()
    }
  }

  function updateBadge() {
    const badge = $('#model-badge')
    if (!badge) return
    const settings = state.settings
    if (!settings) { badge.textContent = ''; return }
    const keyLabel = settings.hasApiKey ? ('已配置 Key' + (settings.apiKeyFrom ? ' · ' + settings.apiKeyFrom : '')) : '未配置 Key'
    badge.textContent = settings.model
    badge.title = keyLabel
    const source = settings.hasApiKey ? ('密钥来自' + (sources[settings.apiKeyFrom] || '本地设置')) : '请配置密钥'
    $('#chat-meta').textContent = [state.presetId, settings.model, source].filter(Boolean).join('  ·  ')
  }

  function renderMessages() {
    const box = $('#chat-messages')
    if (!box) return
    box.innerHTML = ''
    if (!state.messages.length) {
      const welcome = el('div', 'chat-welcome')
      welcome.appendChild(el('div', 'chat-welcome-title', '你好呀，我是 Foxy'))
      welcome.appendChild(el('div', 'chat-welcome-sub', '有什么想聊的，直接告诉我吧。'))
      box.appendChild(welcome)
      return
    }
    for (const message of state.messages) {
      const row = el('div', 'msg ' + (message.role === 'user' ? 'msg-user' : 'msg-assistant'))
      row.appendChild(el('div', 'msg-avatar', message.role === 'user' ? '你' : 'F'))
      const block = el('div','msg-block')
      const copy = el('button','msg-copy','复制')
      copy.type = 'button'
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(message.content)
          copy.textContent = '已复制'
          setTimeout(() => { copy.textContent = '复制' }, 1500)
        } catch { setStatus('复制失败，请选中文字手动复制', true) }
      }
      const stamp = message.at ? new Date(message.at).toLocaleTimeString('zh-CN', { hour:'2-digit', minute:'2-digit' }) : ''
      const meta = el('div', 'msg-meta', stamp)
      meta.appendChild(copy)
      block.append(el('div', 'msg-bubble', message.content), meta)
      row.appendChild(block)
      box.appendChild(row)
    }
    box.scrollTop = box.scrollHeight
  }

  function showTyping() {
    const box = $('#chat-messages')
    if (!box || $('#chat-typing')) return
    const typing = el('div', 'typing')
    typing.id = 'chat-typing'
    typing.appendChild(el('span'))
    typing.appendChild(el('span'))
    typing.appendChild(el('span'))
    box.appendChild(typing)
    box.scrollTop = box.scrollHeight
  }

  function hideTyping() {
    const node = $('#chat-typing')
    if (node) node.remove()
  }

  function setBusy(busy) {
    state.busy = Boolean(busy)
    const button = $('#chat-send-btn')
    const input = $('#chat-input')
    if (button) {
      button.disabled = Boolean(state.switching)
      button.textContent = state.busy ? '停止' : '发送'
    }
    for (const node of [input, $('#chat-clear-btn'), $('#chat-new'), $('#chat-session')]) {
      node.disabled = Boolean(state.busy || state.switching)
    }
  }

  async function loadState() {
    const data = await api('/api/foxy-desktop/chat/state')
    if (state.switching || state.sending) return
    state.messages = Array.isArray(data.messages) ? data.messages : []
    state.settings = data.settings || null
    updateSessions(data)
    state.busy = Boolean(data.busy)
    setBusy(state.busy)
    if (state.busy) setTimeout(() => loadState().catch(error => setStatus(error.message, true)), 1000)
    renderMessages()
    updateBadge()
  }

  function openSettings() {
    const panel = $('#settings-panel')
    if (!panel) return
    const settings = state.settings || {}
    $('#settings-base-url').value = settings.baseUrl || ''
    $('#settings-model').value = settings.model || ''
    $('#settings-api-key').value = ''
    $('#settings-api-key').placeholder = settings.hasApiKey ? '已配置（来源 ' + (settings.apiKeyFrom || '设置') + '）留空保持不变' : '请输入 API Key'
    $('#settings-hint').textContent = settings.hasApiKey
      ? '当前 Key 来源：' + (settings.apiKeyFrom === 'chat' ? '本页设置' : (settings.apiKeyFrom || '未知'))
      : '还没有可用的 API Key。'
    panel.hidden = false
  }

  function closeSettings() {
    const panel = $('#settings-panel')
    if (panel) panel.hidden = true
    $('#settings-api-key').value = ''
  }

  async function saveSettings() {
    const payload = {
      baseUrl: $('#settings-base-url').value.trim(),
      model: $('#settings-model').value.trim(),
      apiKey: $('#settings-api-key').value.trim(),
    }
    const data = await api('/api/foxy-desktop/chat/settings', { method: 'POST', body: JSON.stringify(payload) })
    state.settings = data.settings
    updateBadge()
    closeSettings()
    setStatus('模型设置已保存')
    setTimeout(() => setStatus(''), 2500)
  }

  async function sendMessage() {
    const input = $('#chat-input')
    if (!input || state.busy || state.switching) return
    const text = input.value.trim()
    if (!text) return
    setStatus('')
    state.sending = true
    state.messages.push({ role: 'user', content: text, at: Date.now() })
    input.value = ''
    resizeInput()
    renderMessages()
    setBusy(true)
    showTyping()
    try {
      const data = await api('/api/foxy-desktop/chat/send', { method: 'POST', body: JSON.stringify({ text }) })
      if (Array.isArray(data.messages)) state.messages = data.messages
      if (data.settings) state.settings = data.settings
      updateSessions(data)
      renderMessages()
      updateBadge()
    } catch (error) {
      hideTyping()
      state.messages.pop()
      renderMessages()
      input.value = text
      resizeInput()
      setStatus(error.message || String(error), true)
    } finally {
      hideTyping()
      state.sending = false
      setBusy(false)
      if (input) input.focus()
    }
  }

  async function clearChat() {
    if (state.busy) return
    try {
      if (!state.messages.length || !window.confirm('清空当前对话？其他对话和角色长期记忆会保留。')) return
      const data = await api('/api/foxy-desktop/chat/clear', { method: 'POST', body: '{}' })
      updateSessions(data)
      state.messages = []
      renderMessages()
      setStatus('对话已清空')
      setTimeout(() => setStatus(''), 2000)
    } catch (error) {
      setStatus(error.message || String(error), true)
    }
  }

  function switchTab(tab) {
    const target = tab === 'chat' ? 'chat' : 'console'
    if (tab === 'console') tab = 'core'
    window.__FOXY_CONSOLE__.active = tab
    for (const button of document.querySelectorAll('.topnav-tab')) {
      button.classList.toggle('is-active', button.dataset.tab === tab)
      if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page')
      else button.removeAttribute('aria-current')
    }
    if (target === 'console') window.dispatchEvent(new CustomEvent('foxy-page', { detail: tab }))
    for (const view of document.querySelectorAll('.view')) {
      view.classList.toggle('is-active', view.id === 'view-' + target)
    }
    if (target === 'console') mountConsole()
    else {
      resizeInput()
      if (!state.busy && !state.switching) loadState().catch(error => setStatus(error.message,true))
    }
  }

  function mountConsole() {
    if (state.consoleMounted) return
    state.consoleMounted = true
    const rootNode = $('#console-root')
    if (!rootNode) return
    const React = window.React
    const ReactDOM = window.ReactDOM
    if (!React || !ReactDOM) {
      rootNode.appendChild(el('div', 'console-error', 'React 没有加载成功，无法显示控制台。'))
      return
    }
    const Main = window.__FOXY_CONSOLE__.Main
    if (!Main) {
      rootNode.appendChild(el('div', 'console-error', '无法加载 Foxy 控制台。'))
      return
    }
    class ErrorBoundary extends React.Component {
      constructor(props) { super(props); this.state = { error: null } }
      static getDerivedStateFromError(error) { return { error } }
      componentDidCatch(error) { console.error('[console] render error', error) }
      render() {
        if (this.state.error) {
          return React.createElement('div', { className: 'console-error' }, '控制台渲染出错：' + String(this.state.error && this.state.error.message || this.state.error))
        }
        return this.props.children
      }
    }
    const root = ReactDOM.createRoot(rootNode)
    root.render(React.createElement(ErrorBoundary, null, React.createElement(Main)))
  }

  document.addEventListener('DOMContentLoaded', () => {
    for (const button of document.querySelectorAll('.topnav-tab')) {
      button.addEventListener('click', () => switchTab(button.dataset.tab))
    }
    switchTab('foxy-oopz')
    $('#chat-settings-btn').addEventListener('click', () => { switchTab('chat'); openSettings() })
    $('#settings-close-btn').addEventListener('click', closeSettings)
    $('#settings-save-btn').addEventListener('click', () => saveSettings().catch((error) => setStatus(error.message || String(error), true)))
    $('#chat-clear-btn').addEventListener('click', clearChat)
    $('#chat-new').addEventListener('click', () => changeSession({ create:true }))
    $('#chat-session').addEventListener('change', e => changeSession({ id:e.target.value }))
    $('#chat-input').addEventListener('input', resizeInput)
    $('#chat-send-btn').addEventListener('click', () => {
      if (!state.busy) return sendMessage()
      api('/api/foxy-desktop/chat/cancel', { method:'POST', body:'{}' }).catch(error => setStatus(error.message,true))
    })
    $('#chat-input').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault()
        sendMessage()
      }
    })
    loadState()
      .catch((error) => setStatus('状态加载失败：' + (error.message || error), true))
      .finally(() => { window.__FOXY_READY__ = true })
  })
})()
