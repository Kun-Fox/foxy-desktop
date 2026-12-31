import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { chromium } from 'playwright-core'

const ROOT = fileURLToPath(new URL('.', import.meta.url))
const require = createRequire(import.meta.url)
let AGORA_SDK_FILE = join(ROOT, '..', 'node_modules', 'agora-rtc-sdk-ng', 'AgoraRTC_N-production.js')
try {
  AGORA_SDK_FILE = require.resolve('agora-rtc-sdk-ng/AgoraRTC_N-production.js')
} catch {}
const selfTest = process.argv.includes('--check')
let PORT = selfTest ? 0 : Number(process.env.PORT || 7899)
const HOST = '127.0.0.1'
const DEFAULT_AGORA_APP_ID = process.env.AGORA_APP_ID || '358eebceadb94c2a9fd91ecd7b341602'
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
}

let browser = null
let page = null
let joining = null
let joiningCall = null
let identityTimer = null
let current = null
const captures = []
let lastJoinVad = null
let captureSeq = 0
const MAX_CAPTURES = 40
const MAX_CAPTURE_BYTES = 8 * 1024 * 1024

function resetAudio() {
  if (identityTimer) clearInterval(identityTimer)
  identityTimer = null
  current = null
  captures.length = 0
}

async function ensurePage() {
  if (joining) return await joining
  if (page && !page.isClosed()) return page
  joining = (async () => {
    if (!browser || !browser.isConnected()) {
      browser = await chromium.launch({
        executablePath: EDGE,
        headless: true,
        args: [
          '--autoplay-policy=no-user-gesture-required',
          '--disable-background-timer-throttling',
          '--disable-renderer-backgrounding',
          '--no-first-run',
        ],
      })
    }
    const activeBrowser = browser
    const activePage = await browser.newPage()
    page = activePage
    const lost = () => {
      if (page !== activePage) return
      page = null
      resetAudio()
    }
    activePage.once('close', lost)
    activePage.once('crash', () => { lost(); activePage.close().catch(() => {}) })
    activeBrowser.once('disconnected', lost)
    if (selfTest) {
      const origin = 'http://' + HOST + ':' + PORT
      await page.route('**/*', route => {
        const local = new URL(route.request().url()).origin === origin
        return local ? route.continue() : route.abort()
      })
    }
    await page.goto(`http://${HOST}:${PORT}/agora_player.html`, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await page.waitForFunction(() => typeof window.agoraJoin === 'function', null, { timeout: 15000 })
    return page
  })().catch(async error => {
    await page?.close().catch(() => {})
    throw error
  }).finally(() => { joining = null })
  return await joining
}

function send(res, status, body) {
  const data = Buffer.from(JSON.stringify(body))
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': data.length,
    'cache-control': 'no-store',
  })
  res.end(data)
}

async function readBody(req, limit = 64 * 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('request body too large')
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function serveStatic(req, res) {
  const url = new URL(req.url, `http://${HOST}:${PORT}`)
  if (url.pathname === '/agora.js') {
    const data = await readFile(AGORA_SDK_FILE)
    res.writeHead(200, { 'content-type': MIME['.js'], 'content-length': data.length, 'cache-control': 'no-store' })
    res.end(data)
    return true
  }
  if (url.pathname === '/' || url.pathname === '/agora_player.html') {
    const data = await readFile(join(ROOT, 'agora_player.html'))
    res.writeHead(200, { 'content-type': MIME['.html'], 'content-length': data.length, 'cache-control': 'no-store' })
    res.end(data)
    return true
  }
  return false
}

async function handleJoin(body, res) {
  if (joiningCall) throw new Error('Join in progress')
  const attempt = joiningCall = { session:String(body.session || '') }
  const cancel = () => {
    if (joiningCall !== attempt || res.writableEnded) return
    attempt.cancelled = true
    if (page) void page.close().catch(() => {})
  }
  res.once('close', cancel)
  try {
    return await enterRoom(body, attempt)
  } finally {
    res.off('close', cancel)
    joiningCall = null
  }
}

async function enterRoom(body, attempt) {
  const appId = String(body.appId || '').trim()
  const token = String(body.token || '').trim()
  const roomId = String(body.roomId || '').trim()
  const uid = String(body.uid || '').trim()
  const oopzUid = String(body.oopzUid || '').trim()
  const vad = body.vad && typeof body.vad === 'object' ? body.vad : {}
  if (!roomId) throw new Error('roomId is required')
  if (!uid) throw new Error('uid is required')
  if (!token) throw new Error('token/supplierSign is required')

  resetAudio()
  const p = await ensurePage()
  if (attempt.cancelled) throw new Error('Join cancelled')
  const result = await p.evaluate(async ({ appId, token, roomId, uid, oopzUid, vad }) => {
    if (typeof window.agoraSetCaptureConfig === 'function') window.agoraSetCaptureConfig(vad)
    const joined = await window.agoraJoin(appId || '358eebceadb94c2a9fd91ecd7b341602', token, roomId, uid)
    if (!joined?.ok) return joined
    const identity = await window.agoraSetVoiceIdentity(oopzUid, joined.uid)
    return { ...joined, identity, state: window.agoraGetStatus() }
  }, { appId, token, roomId, uid, oopzUid, vad })

  if (!result?.ok) throw new Error(result?.error || 'Agora join failed')
  if (attempt.cancelled || p !== page) throw new Error('Join cancelled')
  current = { session:attempt.session, appId, roomId, uid, agoraUid: result.uid, oopzUid, joinedAt: Date.now() }
  lastJoinVad = vad
  if (identityTimer) clearInterval(identityTimer)
  identityTimer = setInterval(async () => {
    if (!page || page.isClosed() || !current) return
    try { await page.evaluate(() => window.agoraSetVoiceIdentity()) } catch {}
  }, 10000)
  return { ok: true, audio: true, mode: 'agora', agoraUid: result.uid, identity: result.identity, state: result.state }
}

async function handlePlay(body) {
  if (!current || !page || page.isClosed()) throw new Error('No active call')
  const active = current
  const playback = active.playback = { id: String(body.playId || '') }
  const file = String(body.file || '').trim()
  if (!file) throw new Error('file is required')
  const info = await stat(file)
  if (!info.isFile()) throw new Error('file not found')
  if (info.size > 32 * 1024 * 1024) throw new Error('audio file too large')
  if (!['.mp3','.wav','.ogg','.webm','.m4a'].includes(extname(file).toLowerCase())) throw new Error('Unsupported audio type')
  const data = await readFile(file)
  if (current !== active || active.playback !== playback) throw new Error('Playback cancelled')
  const mime = MIME[extname(file).toLowerCase()] || 'audio/mpeg'
  const result = await page.evaluate(async ({ base64, mime }) => {
    return await window.agoraPlayLocal(base64, mime)
  }, { base64: data.toString('base64'), mime })
  if (!result?.ok) throw new Error(result?.error || 'Agora play failed')
  return { ok: true, ...result }
}

async function handleLeave() {
  if (joiningCall) {
    joiningCall.cancelled = true
    if (page) await page.close().catch(() => {})
  }
  resetAudio()
  if (page && !page.isClosed()) {
    try { await page.evaluate(() => window.agoraLeave()) } catch {}
  }
  current = null
  captures.length = 0
  return { ok: true }
}

async function handleStop(body) {
  if (body.playId && current?.playback?.id !== body.playId) return {ok:true, skipped:true}
  if (current) current.playback = null
  if (page && !page.isClosed()) {
    try { await page.evaluate(() => window.agoraStopAudio()) } catch {}
  }
  return { ok: true }
}

function handleCapture(body) {
  if (!current) return { ok: false, skipped: 'no-call' }
  const uid = String(body.uid || '').trim()
  if (!uid) throw new Error('uid is required')
  const mime = String(body.mime || 'audio/wav').trim()
  const data = String(body.data || '')
  if (!data) throw new Error('data is required')
  const buffer = Buffer.from(data, 'base64')
  if (!buffer.length) throw new Error('empty capture')
  if (buffer.length > MAX_CAPTURE_BYTES) throw new Error('capture too large')
  if (Number(body.startedAt) && Number(body.startedAt) < current.joinedAt - 1000) {
    return { ok:false, skipped:'old-call' }
  }
  const capture = {
    id: ++captureSeq,
    uid,
    mime,
    startedAt: Number(body.startedAt) || Date.now(),
    endedAt: Number(body.endedAt) || Date.now(),
    durationMs: Number(body.durationMs) || 0,
    data: buffer.toString('base64'),
  }
  captures.push(capture)
  while (captures.length > MAX_CAPTURES) captures.shift()
  return { ok: true, id: capture.id, queued: captures.length }
}

function handleCaptures(after = 0) {
  const id = Math.max(0, Number(after) || 0)
  return {
    ok: true,
    session: current?.session,
    captures: captures.filter((item) => item.id > id).slice(0, 4),
    latest: captures.length ? captures[captures.length - 1].id : id,
  }
}

function handleCaptureAck(body) {
  const ids = new Set((Array.isArray(body.ids) ? body.ids : []).map((id) => Number(id)))
  if (ids.size) {
    for (let i = captures.length - 1; i >= 0; i--) {
      if (ids.has(captures[i].id)) captures.splice(i, 1)
    }
  }
  return { ok: true, queued: captures.length }
}

async function captureDebug() {
  if (!page || page.isClosed()) return null
  try {
    return await page.evaluate(() => ({
      capture: typeof window.agoraCaptureStatus === 'function' ? window.agoraCaptureStatus() : null,
      remoteUsers: typeof window.agoraRemoteUsers === 'function' ? window.agoraRemoteUsers() : null,
      state: typeof window.agoraGetStatus === 'function' ? window.agoraGetStatus() : null,
    }))
  } catch (error) {
    return { error: error?.message || String(error) }
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}:${PORT}`)
    if (req.headers.origin && req.headers.origin !== 'http://' + HOST + ':' + PORT) {
      return send(res, 403, { ok: false, error: 'Unexpected origin' })
    }
    if (req.method === 'GET' && (url.pathname === '/health')) {
      const debug = await captureDebug()
      const connected = debug?.state?.connectionState === 'CONNECTED'
      const reconnecting = debug?.state?.connectionState === 'RECONNECTING'
      send(res, 200, {
        ok: true,
        service: 'foxy-oopz-sidecar',
        session: current?.session || joiningCall?.session || '',
        joined: Boolean(current && connected),
        reconnecting: Boolean(current && reconnecting),
        page: !!page && !page.isClosed(),
        browser: !!browser && browser.isConnected(),
        agoraAppId: current?.appId || DEFAULT_AGORA_APP_ID,
        roomId: current?.roomId || '',
        agoraUid: current?.agoraUid || null,
        oopzUid: current?.oopzUid || '',
        captures: captures.length,
        latestCapture: captures.length ? captures[captures.length - 1].id : 0,
        vad: lastJoinVad,
        debug,
      })
      return
    }
    if (req.method === 'GET' && url.pathname === '/voice/debug') {
      return send(res, 200, { ok: true, debug: await captureDebug() })
    }
    if (req.method === 'GET' && url.pathname === '/voice/captures') {
      return send(res, 200, handleCaptures(url.searchParams.get('after')))
    }
    if (req.method === 'GET' && await serveStatic(req, res)) return
    if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'POST required' })

    const body = await readBody(req)
    const owner = current?.session || joiningCall?.session
    if (url.pathname !== '/voice/capture' && owner && body.session !== owner) {
      return send(res, 409, { ok:false, error:'Different voice session' })
    }
    let result
    if (url.pathname === '/voice/join') result = await handleJoin(body, res)
    else if (url.pathname === '/voice/play') result = await handlePlay(body)
    else if (url.pathname === '/voice/leave') result = await handleLeave()
    else if (url.pathname === '/voice/stop') result = await handleStop(body)
    else if (url.pathname === '/voice/capture') result = handleCapture(body)
    else if (url.pathname === '/voice/captures/ack') result = handleCaptureAck(body)
    else return send(res, 404, { ok: false, error: 'not found' })
    send(res, 200, result)
  } catch (error) {
    console.error(`[${req.method} ${req.url}]`, error?.stack || error)
    send(res, 500, { ok: false, error: error?.message || String(error) })
  }
})

server.listen(PORT, HOST, () => {
  PORT = server.address().port
  console.log('foxy-oopz sidecar listening on http://' + HOST + ':' + PORT)
  if (selfTest) {
    checkLocalRuntime().then(() => shutdown()).catch(error => {
      console.error('Voice service check failed:', error.message)
      void shutdown(1)
    })
  }
})

async function checkLocalRuntime() {
  const p = await ensurePage()
  const ok = await p.evaluate(async () => {
    await loadAgoraSdk()
    return window.agoraReady() && typeof window.AgoraRTC.createClient === 'function' &&
      typeof window.agoraPlayLocal === 'function' && !window.agoraGetStatus().hasClient
  })
  if (!ok) throw new Error('Incomplete voice SDK')
  console.log('Edge and Agora SDK loaded offline')
}

let closing = false
async function shutdown(code = 0) {
  if (closing) return
  closing = true
  resetAudio()
  const fallback = setTimeout(() => process.exit(1), 7000)
  fallback.unref()
  try { if (page && !page.isClosed()) await page.close() } catch {}
  try { if (browser && browser.isConnected()) await browser.close() } catch {}
  server.close(() => process.exit(typeof code === 'number' ? code : 0))
  server.closeAllConnections()
}
if (process.send) {
  process.once('disconnect', () => void shutdown())
  process.on('message', message => { if (message === 'stop') void shutdown() })
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
