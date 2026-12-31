import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow, listWindows, resetCaptureCache, scriptsDir } from './capture.js'
import { executeAction, normalizeAction, validateModelAction } from './actions.js'
import { analyzeFrame, endpoint } from './vision.js'
import { describeMemoryState, describeProcessMemory, fetchTestGameState, readProcessMemory, sendTestGameAction, writeProcessMemory } from './memory.js'
import { nextMove } from './policy.js'
import { GameVoice } from './voice.js'
import { loadPersona } from './persona.js'
import { buildVoiceMessages } from './dialogue.js'
import { gameHome, readSettings, redact, writeSettings, DEFAULT_PRESET_ID } from './settings.js'

export const name = 'foxy-game'

const here = dirname(fileURLToPath(import.meta.url))
const packageInfo = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'))
const VERSION = packageInfo.version || '0.0.0'

export const ROUTES = {
  preview: '/api/foxy-game/preview',
  status: '/api/foxy-game/status',
  settings: '/api/foxy-game/settings',
  windows: '/api/foxy-game/windows',
  capture: '/api/foxy-game/capture',
  observe: '/api/foxy-game/observe',
  action: '/api/foxy-game/action',
  start: '/api/foxy-game/start',
  stop: '/api/foxy-game/stop',
  watchStart: '/api/foxy-game/watch/start',
  watchStop: '/api/foxy-game/watch/stop',
  speak: '/api/foxy-game/speak',
  say: '/api/foxy-game/say',
  audio: '/api/foxy-game/audio/devices',
  memoryWrite: '/api/foxy-game/memory/write',
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

async function parseRequestBody(request) {
  const raw = request?.body
  if (raw && typeof raw.getReader === 'function') {
    const text = await new Response(raw).text()
    return text ? JSON.parse(text) : {}
  }
  if (raw && typeof raw === 'object' && !Buffer.isBuffer(raw) && !(raw instanceof Uint8Array)) return raw
  if (typeof request?.json === 'function') {
    try { return await request.json() } catch {}
  }
  if (typeof raw === 'string') return raw ? JSON.parse(raw) : {}
  if (raw && (Buffer.isBuffer(raw) || raw instanceof Uint8Array)) {
    const text = Buffer.from(raw).toString('utf8')
    return text ? JSON.parse(text) : {}
  }
  return {}
}

function summarizeCapture(capture) {
  if (!capture) return null
  const { base64, ...rest } = capture
  return rest
}

function parsePresetId(value) {
  return String(value || '').replace(/\.(ya?ml)$/i, '')
}

export async function listLocalPresets() {
  const home = process.env.FOXY_HOME
  const dir = join(home, 'foxy', 'presets')
  try {
    const { readdir, readFile: readPreset } = await import('node:fs/promises')
    const names = await readdir(dir)
    const rows = []
    for (const entry of names.filter((name) => /\.(ya?ml)$/i.test(name)).sort((a, b) => a.localeCompare(b))) {
      let label = entry.replace(/\.(ya?ml)$/i, '')
      try {
        const text = await readPreset(join(dir, entry), 'utf8')
        const match = text.match(/^\s*name:\s*['"]?([^'"\r\n]+)['"]?\s*$/m)
        if (match?.[1]) label = match[1].trim()
      } catch {}
      rows.push({ id: entry.replace(/\.(ya?ml)$/i, ''), label, file: entry })
    }
    return rows
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
}

export function apply(ctx) {
  let generation = 0
  let controller
  let preview = null
  let dialogue = null
  const voice = new GameVoice(ctx)
  const state = {
    running: false,
    busy: false,
    timer: null,
    watchRunning: false,
    watchTimer: null,
    watchStartedAt: 0,
    startedAt: 0,
    settings: null,
    logs: [],
    lastCapture: null,
    lastDecision: null,
    lastMemory: null,
    lastError: '',
    windows: [],
    steps: 0,
    stopHotkeyProcess: null,
    voiceHistory: [],
  }

  function log(kind, text, extra = {}) {
    const entry = { at: new Date().toISOString(), kind, text: String(text || ''), ...extra }
    state.logs.push(entry)
    const limit = Math.max(10, Number(state.settings?.logLimit) || 80)
    while (state.logs.length > limit) state.logs.shift()
    if (kind === 'error') state.lastError = entry.text
    return entry
  }

  async function settings() {
    if (!state.settings) state.settings = await readSettings()
    return state.settings
  }

  async function refreshSettings() {
    state.settings = null
    return settings()
  }

  async function status() {
    const current = await settings()
    return {
      ok: true,
      name,
      version: VERSION,
      running: state.running,
      watching: state.watchRunning,
      watchStartedAt: state.watchStartedAt,
      watchIntervalMs: Number(current.watchIntervalMs || 20000),
      busy: state.busy,
      startedAt: state.startedAt,
      steps: state.steps,
      settings: redact(current),
      lastCapture: summarizeCapture(state.lastCapture),
      lastDecision: state.lastDecision,
      lastMemory: state.lastMemory,
      lastError: state.lastError,
      logs: state.logs.slice(-60),
      voice: { enabled: current.voiceEnabled, overlay: current.overlayEnabled, running: Boolean(voice.hotkeyProcess || voice.overlayProcess) },
      routes: ROUTES,
    }
  }

  async function ensureTarget(current) {
    const hwnd = Number(current.windowHwnd) || 0
    if (!hwnd && current.mode !== 'memory') {
      if (current.memorySource === 'test-http') return 0
      throw new Error('还没有选择游戏窗口：先刷新窗口并选择 hwnd')
    }
    if (hwnd && !current.windowPid && current.mode !== 'memory') throw new Error('请刷新并重新选择游戏窗口')
    return hwnd
  }

  async function memoryState(current) {
    if (current.memorySource === 'process') {
      const memory = await readProcessMemory(current)
      state.lastMemory = memory
      return memory
    }
    if (current.memorySource !== 'test-http') return null
    const memory = await fetchTestGameState(current)
    state.lastMemory = { player: memory.player, goal: memory.goal, steps: memory.steps, won: memory.won, last: memory.last }
    return memory
  }

  async function observe({ force = false, watchOnly = true, run = generation } = {}) {
    if (state.busy) throw new Error('上一轮观察还没结束')
    state.busy = true
    controller = new AbortController()
    try {
      const current = await settings()
      if (!watchOnly && (!current.enabled || !state.running)) throw new Error('请先启用并启动自动循环')
      const hwnd = await ensureTarget(current)
      const memory = await memoryState(current)
      let capture = null
      let decision
      if (current.mode === 'memory' || (!hwnd && current.memorySource === 'test-http')) {
        if (!memory) throw new Error('memory 模式需要 test-http 或 process 状态源')
        decision = current.memorySource === 'process'
          ? { analysis: describeProcessMemory(memory), action: { type: 'none' }, say: '', confidence: 1 }
          : nextMove(memory)
      } else {
        capture = await captureWindow(current, { force, signal:controller.signal, previousPath: join(gameHome(), 'last-frame.jpg') })
        if (capture.skipped) {
          log('skip', '画面没有变化，跳过本轮')
          return { ok: true, skipped: true, decision: null }
        }
        if (run !== generation || current !== state.settings) return { ok:true, cancelled:true }
        updatePreview(capture)
        if (current.mode === 'hybrid' && !memory) throw new Error('hybrid 模式需要可用的 memory 状态源')
        if (run !== generation) return { ok: true, cancelled: true }
        decision = await analyzeFrame({
          signal: controller.signal,
          settings: current,
          imageBase64: capture.base64,
          mime: capture.mime,
          context: {
            readOnly: watchOnly || !current.autoPlay || current.actionMode === 'none',
            region: capture.region || null,
            memory: memory ? JSON.parse(JSON.stringify(memory)) : null,
            history: state.logs
              .filter((entry) => entry.kind === 'decision')
              .slice(-6)
              .map((entry) => ({ action: entry.action, analysis: entry.text })),
          },
        })
        if (decision.say) log('say', decision.say)
      }

      let actionResult = { ok: true, skipped: true }
      const emergency = (state.running || state.watchRunning) && await stopRequested()
      if (run !== generation || current !== state.settings || emergency) {
        if (emergency && run === generation) await stop()
        return { ok: true, cancelled: true }
      }
      if (!watchOnly && state.running && current.autoPlay && current.actionMode !== 'none' && decision.action && decision.action.type !== 'none') {
        if (current.memorySource === 'test-http') {
          actionResult = await sendTestGameAction(current, decision.action)
        } else {
          validateModelAction(decision.action)
          actionResult = await executeAction(current, decision.action, { hwnd, region:capture?.region, signal:controller.signal })
        }
      }
      if (run !== generation) return { ok: true, cancelled: true }
      state.lastDecision = { ...decision, at: new Date().toISOString(), actionResult }
      state.steps += 1
      log('decision', decision.analysis || '(no analysis)', {
        action: decision.action,
        say: decision.say || '',
        confidence: decision.confidence,
      })
      if ((!watchOnly || state.watchRunning) && decision.say && current.voiceEnabled) {
        void voice.speak(decision.say).catch((error) => log('error', `TTS: ${error instanceof Error ? error.message : String(error)}`))
      } else if (decision.say && current.overlayEnabled) {
        void voice.showText(decision.say).catch((error) => log('error', `字幕: ${error instanceof Error ? error.message : String(error)}`))
      }
      return { ok: true, decision, actionResult, capture: summarizeCapture(capture), memory }
    } catch (error) {
      resetCaptureCache()
      if (run !== generation) return { ok: true, cancelled: true }
      log('error', error instanceof Error ? error.message : String(error))
      throw error
    } finally {
      controller = null
      state.busy = false
    }
  }

  async function loop(run = generation) {
    if (!state.running || run !== generation) return
    if (await stopRequested() && run === generation) {
      await stop()
      log('stop', '收到 F12 紧急停止')
      return
    }
    const current = await settings()
    const started = Date.now()
    try {
      if (run !== generation) return
      await observe({ force: false, watchOnly: false, run })
      failures = 0
    } catch {
      if (run === generation && ++failures >= 3) {
        await stop()
        log('stop', '连续三轮失败，已暂停，请检查最近错误')
      }
    }
    if (!state.running || run !== generation) return
    const interval = Math.max(300, Number(current.captureIntervalMs) || 1500)
    const rateDelay = Math.ceil(60000 / Math.max(1, Number(current.maxStepsPerMinute) || 20))
    const elapsed = Date.now() - started
    state.timer = setTimeout(() => void loop(run), Math.max(interval, rateDelay - elapsed, 250))
  }

  function stopFlagPath() {
    return join(gameHome(), 'auto.stop')
  }

  async function stopRequested() {
    return readFile(stopFlagPath(), 'utf8').then(() => true).catch(() => false)
  }

  async function startStopHotkey(run) {
    if (state.stopHotkeyProcess) return
    await rm(stopFlagPath(), { force: true }).catch(() => {})
    if (run !== generation) return
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', join(scriptsDir(), 'stop-hotkey.ps1'), '-FlagFile', stopFlagPath(), '-Key', 'F12'],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    )
    state.stopHotkeyProcess = child
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('F12 热键启动超时')), 10000)
      child.stdout.once('data', () => { clearTimeout(timer); resolve() })
      child.once('error', error => { clearTimeout(timer); reject(error) })
      child.once('exit', async () => {
        clearTimeout(timer)
        reject(new Error('F12 热键进程已退出'))
        if (state.stopHotkeyProcess !== child || run !== generation) return
        const requested = await stopRequested()
        if (run !== generation) return
        await stop()
        log(requested ? 'stop' : 'error', requested ? '收到 F12 紧急停止' : '热键意外退出，已停止游戏任务')
      })
    })
  }

  async function syncVoice(current, restart = false) {
    const wanted = current.enabled && Boolean(current.voiceEnabled || current.overlayEnabled)
    if (!wanted) {
      await voice.stop()
      return
    }
    if (voice.running && !restart) return
    if (voice.running) await voice.stop()
    try {
      await voice.start(current, (text) => onVoiceTranscript(text))
    } catch (error) {
      log('error', `语音/字幕启动失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  let starting = false
  let stopping = null
  let failures = 0

  async function begin(watch) {
    if (starting || stopping || state.busy) throw new Error('请等待当前操作完成')
    if (state.running || state.watchRunning) throw new Error('请先停止当前任务')
    starting = true
    const run = ++generation
    try {
      const current = await settings()
      if (!current.enabled) throw new Error('请先启用游戏模块并保存')
      if (watch && current.mode === 'memory') throw new Error('屏幕陪伴需要画面模式或混合模式')
      await ensureTarget(current)
      if (run !== generation) return { ok: true, cancelled: true }
      resetCaptureCache()
      failures = 0
      state.steps = 0
      state.lastError = ''
      state.lastDecision = null
      state.lastCapture = null
      preview = null
      await startStopHotkey(run)
      if (run !== generation) return { ok: true, cancelled: true }
      await syncVoice(current)
      if (run !== generation) {
        await voice.stop()
        return { ok: true, cancelled: true }
      }
      if (watch) {
        state.watchRunning = true
        state.watchStartedAt = Date.now()
        log('watch', '已开始屏幕陪伴，仅读取画面')
        void watchLoop(run)
        return { ok: true, watching: true, intervalMs: current.watchIntervalMs }
      }
      state.running = true
      state.startedAt = Date.now()
      log('start', '游戏循环已启动')
      void loop(run)
      return { ok: true, running: true }
    } catch (error) {
      if (run !== generation) return { ok: true, cancelled: true }
      await stop()
      throw error
    } finally {
      starting = false
    }
  }

  const start = () => begin(false)
  const startWatch = () => begin(true)

  function stop() {
    if (stopping) return stopping
    stopping = shutdown().finally(() => { stopping = null })
    return stopping
  }

  async function shutdown() {
    const watching = state.watchRunning
    generation++
    controller?.abort()
    dialogue?.abort()
    state.running = false
    if (state.timer) clearTimeout(state.timer)
    state.timer = null
    if (state.watchRunning) {
      state.watchRunning = false
      if (state.watchTimer) clearTimeout(state.watchTimer)
      state.watchTimer = null
    }
    if (state.stopHotkeyProcess) state.stopHotkeyProcess.kill()
    state.stopHotkeyProcess = null
    await rm(stopFlagPath(), { force: true }).catch(() => {})
    await voice.stop()
    await rm(join(gameHome(),'last-frame.jpg'),{force:true}).catch(() => {})
    log('stop', watching ? '屏幕陪伴已停止' : '游戏循环已停止')
    return { ok: true, running: false, watching: false }
  }

  async function stopWatch() {
    if (!state.watchRunning && !starting) return { ok: true, watching: false }
    return stop()
  }

  async function watchLoop(run = generation) {
    if (!state.watchRunning || run !== generation) return
    if (await stopRequested() && run === generation) {
      await stopWatch()
      log('stop', '收到 F12 紧急停止')
      return
    }
    const current = await settings()
    try {
      if (run !== generation) return
      await observe({ force: false, watchOnly: true, run })
      failures = 0
    } catch {
      if (run === generation && ++failures >= 3) {
        await stop()
        log('stop', '连续三轮失败，已暂停，请检查最近错误')
      }
    }
    if (!state.watchRunning || run !== generation) return
    const interval = Math.max(3000, Number(current.watchIntervalMs) || 20000)
    state.watchTimer = setTimeout(() => void watchLoop(run), interval)
  }

  async function onVoiceTranscript(text) {
    const value = String(text || '').trim()
    if (!value) return
    if (dialogue) throw new Error('上一句还没处理完，请稍候')
    const pending = dialogue = new AbortController()
    try {
      const current = await settings()
      pending.signal.throwIfAborted()
      log('voice', value)
      const reply = state.lastMemory?.won ? '这局已经完成啦。' : current.visionApiKey
        ? await askText(current, value, pending.signal)
        : '我听到了：' + value
      pending.signal.throwIfAborted()
      state.voiceHistory.push({ role:'user', content:value }, { role:'assistant', content:reply })
      state.voiceHistory = state.voiceHistory.slice(-12)
      log('say', reply)
      if (current.voiceEnabled && current.enabled) await voice.speak(reply, current)
      else if (current.overlayEnabled && current.enabled) await voice.showText(reply, current)
      return reply
    } catch (error) {
      if (pending.signal.aborted) throw new Error('已停止本次回复')
      log('error', '回复失败，' + error.message)
      throw error
    } finally {
      if (dialogue === pending) dialogue = null
    }
  }

  async function askText(current, text, signal) {
    const persona = await loadPersona(current)
    const window = state.windows.find((item) => Number(item.hwnd) === Number(current.windowHwnd))
    const messages = buildVoiceMessages({
      text,
      persona,
      game: window?.title || '',
      analysis: state.lastDecision?.analysis || '',
      history: state.voiceHistory.slice(),
    })
    const response = await fetch(endpoint(current.visionBaseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${current.visionApiKey}` },
      body: JSON.stringify({
        model: current.visionModel || 'deepseek-chat',
        temperature: 0.8,
        max_tokens: 300,
        messages,
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    })
    const body = await response.json()
    if (!response.ok) throw new Error(body?.error?.message || `HTTP ${response.status}`)
    return String(body?.choices?.[0]?.message?.content || '').trim() || '嗯，我在听。'
  }

  async function handleSettings(request) {
    if (request.method === 'GET') {
      const current = await settings()
      return json({ ok: true, settings: redact(current), presets: await listLocalPresets(), defaultPreset: DEFAULT_PRESET_ID })
    }
    let patch
    try { patch = await parseRequestBody(request) } catch { return json({ ok: false, error: 'invalid JSON body' }, 400) }
    const current = await settings()
    if (!String(patch.visionApiKey || '').trim()) {
      if (current.visionApiKey && patch.visionBaseUrl && patch.visionBaseUrl !== current.visionBaseUrl) {
        return json({ ok: false, error: '更换视觉接口时请重新填写 API Key' }, 400)
      }
      patch.visionApiKey = current.visionApiKey
    }
    if ((patch.voiceEnabled ?? current.voiceEnabled) && String(patch.pttKey ?? current.pttKey).trim().toUpperCase() === 'F12') {
      return json({ok:false, error:'F12 用于紧急停止，请换一个说话键'},400)
    }
    if (dialogue || starting || stopping || state.running || state.watchRunning || state.busy) await stop()
    resetCaptureCache()
    if (!patch.memoryPresetId && patch.memoryPresetId !== '') patch.memoryPresetId = current.memoryPresetId
    const next = await writeSettings({ ...current, ...patch })
    if (next.windowHwnd !== current.windowHwnd || next.windowPid !== current.windowPid ||
        next.captureRegion !== current.captureRegion || next.mode !== current.mode) {
      state.lastCapture = state.lastDecision = state.lastMemory = preview = null
      state.voiceHistory = []
      state.logs = []
      state.steps = 0
      state.lastError = ''
    }
    state.settings = next
    await syncVoice(next, true)
    log('settings', '设置已保存')
    return json({ ok: true, settings: redact(next), presets: await listLocalPresets(), defaultPreset: DEFAULT_PRESET_ID })
  }

  const service = {
    version: 1,
    contract: 'foxy-game/1',
    status,
    refresh: refreshSettings,
    start,
    stop,
    startWatch,
    stopWatch,
    observe,
    getSettings: settings,
    listPresets: listLocalPresets,
  }
  ctx.provide('foxyGame', service)

  ctx.route(ROUTES.status, ['GET'], async () => json(await status()))
  ctx.route(ROUTES.settings, ['GET', 'POST'], async (request) => {
    try { return await handleSettings(request) } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500)
    }
  })
  ctx.route(ROUTES.windows, ['GET'], async () => {
    try {
      state.windows = await listWindows()
      return json({ ok: true, windows: state.windows })
    } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500)
    }
  })
  function updatePreview(capture) {
    preview = Buffer.from(capture.base64, 'base64')
    state.lastCapture = { ...summarizeCapture(capture), at:Date.now() }
  }

  ctx.route(ROUTES.preview, ['GET'], async () => {
    if (!preview) return new Response(null, {status:204})
    return new Response(preview, {headers:{'content-type':'image/jpeg','cache-control':'no-store','cross-origin-resource-policy':'same-origin'}})
  })

  ctx.route(ROUTES.capture, ['POST'], async (request) => {
    try {
      const current = await settings()
      const capture = await captureWindow(current, { force: true })
      if (state.settings !== current) return json({ok:true, cancelled:true})
      updatePreview(capture)
      log('capture', `截图 ${capture.width}×${capture.height}，${Math.round((capture.bytes || 0) / 1024)} KB`)
      return json({ ok: true, ...capture })
    } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500)
    }
  })
  ctx.route(ROUTES.observe, ['POST'], async (request) => {
    try {
      let body = {}
      try { body = await parseRequestBody(request) } catch {}
      const result = await observe({ force: body.force === true, watchOnly: true })
      return json(result)
    } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500)
    }
  })
  ctx.route(ROUTES.action, ['POST'], async (request) => {
    try {
      const body = await parseRequestBody(request)
      const current = await settings()
      if (!current.enabled || !current.autoPlay || current.actionMode === 'none') return json({ ok: false, error: '未开启自动操作' }, 403)
      const action = normalizeAction(body.action || body)
      if (current.memorySource === 'test-http') return json(await sendTestGameAction(current, action))
      return json(await executeAction(current, body.action || body, { hwnd:current.windowHwnd }))
    } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500)
    }
  })
  ctx.route(ROUTES.start, ['POST'], async () => {
    try { return json(await start()) } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500)
    }
  })
  ctx.route(ROUTES.stop, ['POST'], async () => json(await stop()))
  ctx.route(ROUTES.watchStart, ['POST'], async () => {
    try { return json(await startWatch()) } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500)
    }
  })
  ctx.route(ROUTES.watchStop, ['POST'], async () => json(await stopWatch()))
  ctx.route(ROUTES.speak, ['POST'], async (request) => {
    try {
      const body = await parseRequestBody(request)
      const current = await settings()
      if (!current.enabled || !current.voiceEnabled) return json({ ok: false, error: 'voiceEnabled is false' }, 400)
      return json(await voice.speak(body.text || '', current))
    } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500)
    }
  })
  ctx.route(ROUTES.say, ['POST'], async (request) => {
    try {
      const body = await parseRequestBody(request)
      const text = String(body.text || '').trim()
      if (!text) return json({ ok: false, error: 'text is required' }, 400)
      const reply = await onVoiceTranscript(text)
      return json({ ok: true, reply: reply || '' })
    } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500)
    }
  })
  ctx.route(ROUTES.memoryWrite, ['POST'], async (request) => {
    try {
      const body = await parseRequestBody(request)
      const current = await settings()
      if (!current.memoryWriteEnabled) return json({ ok: false, error: '内存写入未开启' }, 403)
      const result = await writeProcessMemory(current, body.value)
      log('memory-write', `写入 ${result.process} ${result.address} = ${result.value}`, { oldValue: result.oldValue })
      return json(result)
    } catch (error) {
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500)
    }
  })
  ctx.route(ROUTES.audio, ['GET'], async () => {
    try {
      const current = await settings()
      return json({ ok: true, devices: await voice.listDevices(current) })
    } catch (error) {
      return json({ ok: false, devices: [], error: error instanceof Error ? error.message : String(error) }, 500)
    }
  })

  void settings().then((current) => syncVoice(current)).catch((error) => log('error', `语音初始化失败：${error instanceof Error ? error.message : String(error)}`))
  ctx.onDispose(stop)
  ctx.logger?.info?.(`[foxy-game] ready; settings=${join(gameHome(), 'settings.json')}`)
  return { service, status }
}

export const internals = {
  parseRequestBody,
  summarizeCapture,
  parsePresetId,
}
