'use strict'

const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createHostContext } = require('./context')
const { createChatService } = require('./chat')

const MODULE_DIRS = ['foxy', 'foxy-memory', 'foxy-bili', 'foxy-weibo', 'foxy-game', 'foxy-oopz']

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 8 * 1024 * 1024) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text) return null
  try { return JSON.parse(text) } catch { return text }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

function createRequest(req, body, port) {
  return new Request('http://127.0.0.1:' + port + req.url, {
    method: req.method,
    headers: req.headers,
    body: body == null ? undefined : JSON.stringify(body),
  })
}

async function startHost({ appDir, dataDir, log }) {
  process.env.FOXY_HOME = dataDir
  process.env.FOXY_DESKTOP_APP_DIR = appDir

  const routeTable = new Map()
  const ctx = createHostContext(log, (pathname, methods, handler) => {
    for (const method of methods) {
      const key = method + ' ' + pathname
      if (routeTable.has(key)) throw new Error('重复路由 ' + key)
      routeTable.set(key, handler)
    }
  })
  // The console enumerates user presets, while chat also knows the bundled one.
  const presetDir = path.join(dataDir, 'foxy', 'presets')
  fs.mkdirSync(presetDir, { recursive: true })
  if (!fs.existsSync(path.join(presetDir, 'foxy3.yaml')) && !fs.existsSync(path.join(presetDir, 'foxy3.yml'))) {
    fs.copyFileSync(path.join(appDir, 'modules', 'foxy', 'presets', 'foxy3.yml'),
      path.join(presetDir, 'foxy3.yml'), fs.constants.COPYFILE_EXCL)
  }

  for (const id of MODULE_DIRS) {
    try {
      const module = await import(pathToFileURL(path.join(appDir, 'modules', id, 'lib', 'index.js')).href)
      const instance = await module.apply(ctx, {})
      if (typeof instance?.dispose === 'function') ctx.onDispose(() => instance.dispose())
      log('[host] applied ' + id)
    } catch (error) {
      await ctx.dispose()
      throw new Error('无法加载模块 ' + id + '：' + error.message, { cause: error })
    }
  }

  const { checkSpeech, manage, dispose } = require('./speech')
  ctx.onDispose(dispose)
  for (const platform of ['game','oopz']) {
    ctx.route('/api/foxy-' + platform + '/speech/profiles', ['GET','POST'], async request => {
      try {
        const body=request.method==='POST' ? await request.json() : {}
        return Response.json({profiles:await manage(dataDir,platform,body)}, {headers:{'cache-control':'no-store'}})
      } catch(error) { return Response.json({error:error.message},{status:400}) }
    })
    ctx.route('/api/foxy-' + platform + '/speech/check', ['POST'], async () =>
      Response.json(await checkSpeech(dataDir, platform)))
  }

  const chat = createChatService({ ctx, dataDir, appDir, log })
  const webDir = path.join(appDir, 'web')
  const modulesDir = path.join(appDir, 'modules')

  const server = http.createServer(async (req, res) => {
    try {
      const authority = '127.0.0.1:' + server.address().port
      if (req.headers.host !== authority || (req.headers.origin && req.headers.origin !== 'http://' + authority)
          || req.headers['sec-fetch-site'] === 'cross-site') {
        res.writeHead(403); res.end('forbidden'); return
      }
      const url = new URL(req.url, 'http://' + authority)
      const pathname = decodeURIComponent(url.pathname)
      const method = String(req.method || 'GET').toUpperCase()

      if (pathname.startsWith('/api/foxy-desktop/')) {
        const body = method === 'GET' || method === 'HEAD' ? null : await readBody(req)
        const result = await chat.handle(method, pathname, body)
        if (result) { sendJson(res, result.status, result.payload); return }
        sendJson(res, 404, { ok: false, error: '未知接口 ' + pathname })
        return
      }

      if (pathname.startsWith('/api/')) {
        const entry = routeTable.get(method + ' ' + pathname)
        if (!entry) { sendJson(res, 404, { ok: false, error: '未知接口 ' + pathname }); return }
        const body = method === 'GET' || method === 'HEAD' ? null : await readBody(req)
        const request = createRequest(req, body, server.address().port)
        const response = await entry(request)
        if (response && typeof response.arrayBuffer === 'function' && typeof response.status === 'number') {
          const headers = {}
          if (response.headers && typeof response.headers.forEach === 'function') {
            response.headers.forEach((value, key) => { headers[key] = value })
          }
          const buffer = Buffer.from(await response.arrayBuffer())
          res.writeHead(response.status, headers)
          res.end(buffer)
          return
        }
        if (response === undefined || response === null) { res.writeHead(204); res.end(); return }
        sendJson(res, 200, response)
        return
      }

      let targetRoot = webDir
      let relative = pathname === '/' ? '/index.html' : pathname
      if (relative.startsWith('/modules/')) {
        if (!MODULE_DIRS.some(id => relative === '/modules/' + id + '/lib/client.js')) {
          res.writeHead(404); res.end(); return
        }
        targetRoot = modulesDir
        relative = relative.slice('/modules'.length)
      }
      const filePath = path.normalize(path.join(targetRoot, relative))
      if (!filePath.startsWith(path.normalize(targetRoot + path.sep)) && filePath !== path.normalize(targetRoot)) {
        res.writeHead(403); res.end('forbidden'); return
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('not found')
        return
      }
      const ext = path.extname(filePath).toLowerCase()
      res.writeHead(200, { 'content-type': CONTENT_TYPES[ext] || 'application/octet-stream', 'cache-control': 'no-store' })
      fs.createReadStream(filePath).pipe(res)
    } catch (error) {
      log('[host] request failed: ' + (error && error.stack || error))
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: String(error && error.message || error) })
      else res.end()
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  const url = 'http://127.0.0.1:' + port + '/'
  log('[host] listening ' + url)

  return {
    url,
    port,
    async dispose() {
      chat.cancel()
      await ctx.dispose()
      await new Promise((resolve) => server.close(() => resolve()))
    },
  }
}

module.exports = { startHost }
