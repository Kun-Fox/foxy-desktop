import { createHash, randomUUID } from 'node:crypto'
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { copyFileSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const name = 'foxy-memory'

function resolveDataDir(config) {
  if (typeof config.dataDir === 'string' && config.dataDir.trim()) return config.dataDir.trim()
  const home = process.env.FOXY_HOME
  return join(home, 'foxy', 'memory')
}

function clip(text, max) {
  const value = String(text || '').trim()
  return value.length > max ? `${value.slice(0, max)}…` : value
}

function roleSpeaker(entry, config) {
  const speaker = String(entry.speaker || '').trim()
  if (speaker && speaker !== 'user' && speaker !== 'assistant') return speaker
  if (entry.role === 'assistant') return config.assistantLabel || 'Foxy'
  return config.userLabel || 'kunfox'
}

function normalizePlatform(value) {
  const platform = String(value || 'desktop').trim().toLowerCase()
  return platform || 'desktop'
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

async function readJsonBody(request) {
  if (typeof request?.json === 'function') {
    try {
      return await request.json()
    } catch {}
  }
  const raw = request?.body
  if (raw && typeof raw.getReader === 'function') {
    const text = await new Response(raw).text()
    return text ? JSON.parse(text) : {}
  }
  if (typeof raw === 'string') return raw ? JSON.parse(raw) : {}
  if (raw && (Buffer.isBuffer(raw) || raw instanceof Uint8Array)) {
    const text = Buffer.from(raw).toString('utf8')
    return text ? JSON.parse(text) : {}
  }
  return {}
}

function formatEntry(entry, config) {
  const date = new Date(entry.createdAt).toISOString().slice(0, 16).replace('T', ' ')
  const platform = entry.sourceLabel || (entry.platform === 'desktop' ? 'Foxy 桌面版' : entry.platform) || 'Foxy 桌面版'
  return `- [${date}] [${platform} 平台] ${roleSpeaker(entry, config)}: ${entry.content}`
}

export function apply(ctx, config = {}) {
  const settingsFile = join(process.env.FOXY_HOME, 'foxy', 'settings.json')
  try {
    const saved = JSON.parse(readFileSync(settingsFile, 'utf8'))
    for (const key of ['provider', 'bridgeUrl', 'bridgeToken', 'bridgePresetId', 'batchSize', 'flushIntervalMs', 'syncIntervalMs', 'extractModel']) {
      if (saved[key] !== undefined) config[key] = saved[key]
    }
  } catch {}
  config = {
    ...config,
    userLabel: config.userLabel || 'kunfox',
    assistantLabel: config.assistantLabel || 'Foxy',
  }
  const dataDir = resolveDataDir(config)
  const entriesFile = join(dataDir, config.entriesFile || 'entries.jsonl')
  const maxEntries = Math.max(1, Number(config.maxEntries) || 5000)
  const maxContentChars = Math.max(200, Number(config.maxContentChars) || 4000)
  const maxContextEntries = Math.max(1, Number(config.maxContextEntries) || 20)
  const maxContextChars = Math.max(500, Number(config.maxContextChars) || 6000)

  const entries = new Map()
  let ready = null

  async function rewrite() {
    const temp = `${entriesFile}.tmp`
    const body = [...entries.values()].map((entry) => JSON.stringify(entry)).join('\n')
    await writeFile(temp, body ? `${body}\n` : '', 'utf8')
    await rename(temp, entriesFile)
  }

  function normalize(entry) {
    if (!entry || !entry.id || !entry.content) return null
    entry.type ||= 'conversation'
    entry.status ||= 'active'
    entry.platform = normalizePlatform(entry.platform)
    entry.sourceLabel ||= entry.platform === 'desktop' ? 'Foxy 桌面版' : entry.platform
    entry.keywords = Array.isArray(entry.keywords) ? entry.keywords : []
    entry.summary ||= ''
    entry.importance = Number(entry.importance) || 0.5
    entry.createdAt = Number(entry.createdAt) || Date.now()
    entry.updatedAt = Number(entry.updatedAt) || entry.createdAt
    if (!entry.speaker) entry.speaker = entry.role === 'assistant' ? config.assistantLabel || 'Foxy' : config.userLabel || 'kunfox'
    return entry
  }

  async function init() {
    await mkdir(dataDir, { recursive: true })
    try {
      const text = await readFile(entriesFile, 'utf8')
      for (const line of text.split(/\r?\n/)) {
        if (!line.trim()) continue
        try {
          const entry = normalize(JSON.parse(line))
          if (entry) entries.set(entry.id, entry)
        } catch {
          // Skip a damaged line rather than losing the whole archive.
        }
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
  }

  ready = init().catch((error) => {
    ctx.logger?.warn?.(`[foxy-memory] failed to load ${entriesFile}: ${error instanceof Error ? error.message : String(error)}`)
  })

  // Serialise appends with file replacement (archive, trim, reload).
  let writes = ready
  function mutate(fn) {
    const next = writes.then(fn)
    writes = next.catch(() => {})
    return next
  }

  async function reload() {
    return mutate(async () => {
      entries.clear()
      await init()
    })
  }

  async function record(input = {}) {
    await ready
    const role = input.role === 'assistant' ? 'assistant' : input.role === 'user' ? 'user' : ''
    if (!role) throw new TypeError('memory role must be user or assistant')
    const content = clip(input.text, maxContentChars)
    if (!content) return null

    const presetId = String(input.presetId || 'foxy3')
    const sessionId = String(input.sessionId || '')
    const platform = normalizePlatform(input.platform || input.sourceLabel)
    const sourceLabel = input.sourceLabel || (platform === 'desktop' ? 'Foxy 桌面版' : platform)
    const speaker = String(
      input.speaker || input.speakerLabel || (role === 'assistant' ? config.assistantLabel || 'Foxy' : config.userLabel || 'kunfox'),
    )
    const last = [...entries.values()].at(-1)
    if (
      last &&
      last.role === role &&
      last.presetId === presetId &&
      last.sessionId === sessionId &&
      last.platform === platform &&
      last.speaker === speaker &&
      last.status === 'active' &&
      last.content === content &&
      Math.abs(Number(input.at || Date.now()) - last.createdAt) < 1000
    ) {
      return last
    }

    const now = Number(input.at) || Date.now()
    const entry = normalize({
      id: randomUUID(),
      presetId,
      sessionId,
      platform,
      sourceLabel,
      sourceConversationId: input.conversationId || '',
      channelId: input.channelId || '',
      eventType: input.eventType || '',
      speakerKey: input.speakerKey || '',
      speaker,
      role,
      type: 'conversation',
      status: 'active',
      content,
      keywords: Array.isArray(input.keywords) ? input.keywords : [],
      summary: '',
      importance: role === 'assistant' ? 0.4 : 0.5,
      createdAt: now,
      updatedAt: now,
    })
    await appendFile(entriesFile, `${JSON.stringify(entry)}\n`, 'utf8')

    entries.set(entry.id, entry)
    let trimmed = false
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value
      if (oldest === undefined) break
      entries.delete(oldest)
      trimmed = true
    }
    if (trimmed) await rewrite()
    return entry
  }

  async function context(input = {}) {
    await ready
    const presetId = String(input.presetId || 'foxy3')
    const limit = Math.min(maxContextEntries, Math.max(1, Number(input.limit) || maxContextEntries))
    if (input.platform === 'oopz') {
      return scopedContext([...entries.values()].filter(entry => entry.presetId === presetId), input, limit)
    }
    const picked = [...entries.values()]
      .filter((entry) => entry.presetId === presetId && entry.status === 'active')
      .slice(-limit)
    if (!picked.length) return ''

    const lines = []
    let size = 0
    for (const entry of picked.reverse()) {
      const line = formatEntry(entry, config)
      if (size + line.length > maxContextChars) break
      lines.push(line)
      size += line.length + 1
    }
    return lines.reverse().join('\n')
  }

  function scopedContext(rows, input, limit) {
    if (!input.conversationId) return ''
    const terms = String(input.query || '').toLowerCase().match(/[a-z0-9]{2,}|[\u4e00-\u9fff]{2,}/g) || []
    const tokens = new Set()
    for (const term of terms) {
      tokens.add(term)
      if (/^[\u4e00-\u9fff]/.test(term)) {
        for (let i=0; i<term.length-1; i++) tokens.add(term.slice(i,i+2))
      }
    }
    const picked = rows.filter(row =>
      row.platform === 'oopz' && row.status === 'active' && row.sourceConversationId === input.conversationId
    ).map(row => {
      const body = String(row.content || '').toLowerCase()
      const score = [...tokens].reduce((n, word) => n + Number(body.includes(word)), 0)
      return {row,score,at:+new Date(row.createdAt)}
    }).sort((a,b) => b.score-a.score || b.at-a.at).slice(0,limit)
    return picked.sort((a,b)=>a.at-b.at).map(({row}) => {
      const label = row.speaker ? row.speaker + '：' : ''
      return label + clip(row.content, 600)
    }).join('\n').slice(-2400)
  }

  async function listPage(input = {}) {
    await ready
    const presetId = input.presetId === undefined ? undefined : String(input.presetId)
    const status = input.status === undefined ? 'active' : String(input.status)
    const limit = Math.min(500, Math.max(1, Number(input.limit) || 50))
    const start = Math.max(0, (Math.floor(Number(input.page) || 1) - 1) * limit)
    const needle = String(input.keyword || '').trim().toLowerCase()
    const matched = [...entries.values()].filter(entry =>
      (presetId === undefined || entry.presetId === presetId) &&
      (status === '*' || status === 'all' || entry.status === status) &&
      (!input.platform || entry.platform === normalizePlatform(input.platform)) &&
      (!needle || [entry.content,entry.summary,entry.speaker,entry.sourceLabel,entry.platform,...entry.keywords]
        .join('\n').toLowerCase().includes(needle))
    ).reverse().sort((a,b) => b.createdAt-a.createdAt)
    return { items: matched.slice(start,start+limit), total: matched.length }
  }

  async function list(input = {}) {
    return (await listPage(input)).items
  }

  async function search(query, input = {}) {
    await ready
    const needle = String(query || '').trim().toLowerCase()
    if (!needle) return []
    return (await listPage({...input,keyword:needle,limit:input.limit || 20})).items
  }

  async function archive(id) {
    await ready
    const entry = entries.get(String(id))
    if (!entry) return null
    const archived = {...entry,status:'archived',updatedAt:Date.now()}
    entries.set(entry.id,archived)
    try { await rewrite() } catch (error) { entries.set(entry.id,entry); throw error }
    return archived
  }

  function stats() {
    const byPreset = {}
    const byPlatform = {}
    for (const entry of entries.values()) {
      byPreset[entry.presetId] ??= { active: 0, archived: 0 }
      byPreset[entry.presetId][entry.status === 'archived' ? 'archived' : 'active'] += 1
      byPlatform[entry.platform] ??= { active: 0, archived: 0 }
      byPlatform[entry.platform][entry.status === 'archived' ? 'archived' : 'active'] += 1
    }
    return { dataDir, entriesFile, provider:'local', total: entries.size, byPreset, byPlatform, platforms:byPlatform }
  }

  const provider = Object.freeze({
    name: 'local',
    version: 1,
    record: input => mutate(() => record(input)),
    context,
    list,
    listPage,
    search,
    archive: id => mutate(() => archive(id)),
    stats,
  })

  const bridgeUrl = String(config.bridgeUrl || '').trim().replace(/\/+$/, '')
  const bridgeToken = String(config.bridgeToken || '').trim()
  let bridgePresetId = String(config.bridgePresetId || config.presetId || 'foxy3（Character）')
  const bridgeTimeoutMs = Math.max(1000, Number(config.bridgeTimeoutMs) || 15000)

  const batchSize = Math.max(1, Number(config.batchSize) || 8)
  const flushIntervalMs = Math.max(1000, Number(config.flushIntervalMs) || 30000)
  const syncIntervalMs = Math.max(5000, Number(config.syncIntervalMs) || 60000)
  const pendingBySession = new Map()
  let flushTimer
  const inFlight = new Map()
  const queuePath = join(dataDir, 'pending-' + createHash('sha256').update(bridgeUrl).digest('hex').slice(0,16) + '.json')
  let saving = Promise.resolve()
  let ingestError = ''
  async function saveQueue() {
    const job = saving.then(async () => {
      await ready
      const rows = [...pendingBySession].filter(([,messages]) => messages.length)
      await writeFile(queuePath+'.tmp', JSON.stringify(rows), 'utf8')
      await rename(queuePath+'.tmp',queuePath)
    })
    saving = job.catch(() => {})
    return job
  }

  function pendingFor(sessionId) {
    const key = String(sessionId || 'default')
    if (!pendingBySession.has(key)) pendingBySession.set(key, [])
    return pendingBySession.get(key)
  }

  async function flushSession(key) {
    if (inFlight.has(key)) return inFlight.get(key)
    const task = ingest(key).finally(() => inFlight.delete(key))
    inFlight.set(key,task)
    return task
  }

  async function ingest(key) {
    const queue = pendingBySession.get(key)
    const messages = queue?.slice()
    if (!messages?.length) return { created: 0 }
    try {
      const first = messages[0] || {}
      const result = await bridgePost('/ingest', {
        presetId: first.presetId,
        sessionId: first.sessionId,
        conversationId: first.conversationId || undefined,
        scene: first.scene || 'desktop',
        platform: first.platform || 'desktop',
        channelType: first.channelType || 'private',
        channelId: first.channelId || key,
        eventType: first.eventType || 'conversation',
        keywords: first.platform === 'oopz' || first.platform === 'desktop'
          ? [first.platform,first.sourceLabel].filter(Boolean) : undefined,
        sourceLabel: first.sourceLabel || 'Foxy 桌面版',
        messages,
      })
      if (Number(result.created) !== messages.length) throw new Error('写入数量与请求不匹配')
      sourceCache.delete(first.platform)
      queue.splice(0,messages.length)
      if (!queue.length) pendingBySession.delete(key)
      ingestError = ''
      await saveQueue()
      void syncBridge().catch(() => {})
      ctx.logger?.info?.(`[foxy-memory] flushed ${messages.length} messages -> ${result.created || 0} memories`)
      return result
    } catch (error) {
      ctx.logger?.warn?.(`[foxy-memory] ingest failed; keeping ${messages.length} pending: ${error instanceof Error ? error.message : String(error)}`)
      ingestError = '写入共享记忆失败，待写入内容已保留。请检查记忆服务后重试。'
      return { created: 0, pending: messages.length }
    }
  }

  async function flushAll() {
    for (const key of [...pendingBySession.keys()]) await flushSession(key)
  }

  async function bridgePost(path, body = {}) {
    if (!bridgeUrl) throw new Error('foxy-memory bridgeUrl is not configured')
    const url = new URL(`${bridgeUrl}${path}`)
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(bridgeToken ? { authorization: `Bearer ${bridgeToken}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(bridgeTimeoutMs),
    })
    const data = await response.json().catch(() => null)
    if (!data || !response.ok || data.ok === false) {
      throw new Error(data?.error || `bridge HTTP ${response.status}`)
    }
    return data
  }

  // Koishi 侧返回的分面统计按全集计算，仅用于展示来源平台数量。
  let bridgeSummary = { total: 0, platforms: {}, syncedAt: 0 }
  let lastSyncError = ''

  function bridgePlatforms(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    const counts = Object.fromEntries(Object.entries(value).filter(([, count]) => Number.isFinite(Number(count))))
    for (const key of ['oopz','desktop']) {
      if (bridgeSummary.platforms[key] && !counts[key]) counts[key]=bridgeSummary.platforms[key]
    }
    return counts
  }

  async function syncBridge() {
    const result = await bridgePost('/list', {
      presetId: bridgePresetId,
      status: 'active',
      page: 1,
      pageSize: 1,
    })
    const total = Number(result.total)
    const platforms = bridgePlatforms(result.facets?.platforms)
    bridgeSummary = {
      total: Number.isFinite(total) ? total : bridgeSummary.total,
      platforms: Object.keys(platforms).length ? platforms : bridgeSummary.platforms,
      syncedAt: Date.now(),
    }
    lastSyncError = ''
    return bridgeSummary
  }

  async function syncNow() {
    try {
      await flushAll()
      if (ingestError) throw new Error(ingestError)
      sourceCache.clear()
      const summary = await syncBridge()
      return { ok: true, ...summary, provider: 'livingmemory' }
    } catch (error) {
      lastSyncError = error instanceof Error ? error.message : String(error)
      return { ok: false, error: lastSyncError, provider: 'livingmemory' }
    }
  }

  // Earlier Koishi providers keep the conversation id but leave unknown platforms blank.
  // Use a searchable marker to find candidates, then validate the actual source.
  const sourceCache = new Map()
  function identify(row) {
    const source = String(row.sourceConversationId || '').split(':',1)[0]
    if (source === 'oopz' || source === 'desktop') return {...row,platform:source}
    return row
  }

  async function sourceRows(platform) {
    const cached = sourceCache.get(platform)
    if (cached && (cached.loading || Date.now()-cached.at < 15000)) return cached.result
    const presetId = bridgePresetId
    const entry = {loading:true}
    entry.result = (async()=>{
      const rows = new Map()
      let page = 1
      while (true) {
        const result = await bridgePost('/list',{
          presetId, status:'all', keyword:platform === 'oopz' ? 'oopz' : 'Foxy 桌面版', page, pageSize:100,
        })
        const batch = result.items || []
        for (const row of batch.map(identify)) {
          if (row.platform === platform && row.presetId === presetId) rows.set(row.id,row)
        }
        if (batch.length < 100 || page*100 >= result.total) break
        page++
      }
      if (bridgePresetId !== presetId || sourceCache.get(platform) !== entry) return []
      if (rows.size) bridgeSummary.platforms[platform] = rows.size
      else delete bridgeSummary.platforms[platform]
      entry.at = Date.now()
      entry.loading = false
      return [...rows.values()]
    })().catch(error=>{
      if (sourceCache.get(platform) === entry) sourceCache.delete(platform)
      throw error
    })
    sourceCache.set(platform,entry)
    return entry.result
  }

  async function bridgeListPage(input = {}) {
    if (input.platform === 'oopz' || input.platform === 'desktop') {
      const rows = await sourceRows(input.platform)
      const status = input.status || 'active'
      const needle = String(input.keyword || '').trim().toLowerCase()
      const filtered = rows.filter(row =>
        (['*','all'].includes(status) || row.status===status) &&
        (!needle || [row.content,row.summary,row.sourceLabel,...(row.keywords||[])].join('\n').toLowerCase().includes(needle)))
      const limit = Math.min(100,Math.max(1,Number(input.limit)||50))
      const start = Math.max(0,(Number(input.page||1)-1)*limit)
      return {items:filtered.slice(start,start+limit),total:filtered.length}
    }
    const status = input.status === '*' ? 'all' : input.status || 'active'
    const result = await bridgePost('/list', {
      presetId: bridgePresetId,
      platform: input.platform,
      status,
      keyword: input.keyword,
      page: input.page || 1,
      pageSize: input.limit || input.pageSize || 50,
    })
    const items = Array.isArray(result.items) ? result.items.map(identify) : []
    const total = Number(result.total)
    const platforms = bridgePlatforms(result.facets?.platforms)
    for (const entry of items) {
      if (entry.platform && !platforms[entry.platform]) platforms[entry.platform] = 1
    }
    bridgeSummary = {
      // 仅无筛选的活跃列表代表整个记忆池的总数。
      total: result.facets?.statuses?.active ?? (status === 'active' && !input.platform && !input.keyword && Number(input.page || 1) === 1 && Number.isFinite(total)
        ? total
        : bridgeSummary.total),
      platforms: Object.keys(platforms).length ? platforms : bridgeSummary.platforms,
      syncedAt: Date.now(),
    }
    return { items, total: Number.isFinite(total) ? total : items.length }
  }

  function bridgePlatformLabel(value) {
    const platform = String(value || '').toLowerCase()
    if (platform === 'oopz') return 'OOPZ'
    if (platform === 'qq') return 'QQ'
    if (platform === 'weibo') return '微博'
    if (platform === 'bilibili') return 'B站'
    if (platform === 'desktop') return 'Foxy 桌面版'
    return value || 'Koishi'
  }

  function bridgeMemoryLine(item) {
    const raw = String(item?.content || item?.summary || '').replace(/\s+/g, ' ').trim()
    const content = clip(raw, maxContentChars)
    if (!content) return ''
    const timestamp = Number(new Date(item?.updatedAt || item?.createdAt))
    const date = Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 16).replace('T', ' ') : ''
    const platform = bridgePlatformLabel(item?.platform)
    return `- [${[date, platform].filter(Boolean).join(' ')}] ${content}`
  }

  // 无检索词的回忆取 Koishi 最新记忆；预算超出时优先保留最新条目。
  function formatBridgeMemories(items, limit) {
    const lines = []
    let size = 0
    for (const item of items.slice(0, limit)) {
      const line = bridgeMemoryLine(item)
      if (!line) continue
      if (size + line.length > maxContextChars) break
      lines.push(line)
      size += line.length + 1
    }
    return lines.reverse().join('\n')
  }

  async function persistBridgePreset(presetId) {
    const value = String(presetId || '').trim()
    if (!value) throw new Error('presetId is required')
    await flushAll()
    if (pendingBySession.size) throw new Error('仍有待写入记忆，请先完成同步')
    sourceCache.clear()
    bridgePresetId = value
    let saved = {}
    try { saved = JSON.parse(readFileSync(settingsFile, 'utf8')) } catch {}
    saved.bridgePresetId = value
    await mkdir(dirname(settingsFile), { recursive: true })
    await writeFile(settingsFile, `${JSON.stringify(saved, null, 2)}\n`, 'utf8')
    void syncBridge().catch(() => {})
    return { ok: true, presetId: value }
  }

  const bridgeProvider = bridgeUrl
    ? Object.freeze({
        name: 'livingmemory',
        version: 1,
        async record(input = {}) {
          const sessionId = String(input.sessionId || 'default')
          const key = JSON.stringify([bridgePresetId,input.platform || 'desktop',input.conversationId || '',sessionId])
          const messages = pendingFor(key)
          messages.push({
            sessionId, presetId:bridgePresetId, conversationId:input.conversationId,
            role: input.role,
            text: input.text,
            at: input.at || Date.now(),
            scene: input.scene || 'desktop',
            platform: input.platform || 'desktop',
            sourceLabel: input.sourceLabel || 'Foxy 桌面版',
            eventType: input.eventType || 'conversation',
            channelType: input.channelType || 'private',
            channelId: input.channelId || sessionId,
            speakerKey: input.speakerKey || '',
            speakerLabel: input.speakerLabel || '',
            title: input.title || '',
            url: input.url || '',
          })
          await saveQueue()
          if (input.platform === 'oopz' && !inFlight.has(key)) {
            // Do not hold the call open for a slow or disconnected bridge.
            await Promise.race([flushSession(key),new Promise(resolve=>setTimeout(resolve,2000).unref())])
          } else if (messages.length >= batchSize) await flushSession(key)
          return {
            id: `pending:${sessionId}`,
            presetId: bridgePresetId,
            platform: input.platform || 'desktop',
            sourceLabel: input.sourceLabel || 'Foxy 桌面版',
            role: input.role,
            content: input.text,
            createdAt: Number(new Date(input.at)) || Date.now(),
            pending: messages.length,
          }
        },
        async context(input = {}) {
          const limit = Math.min(maxContextEntries, Math.max(1, Number(input.limit) || maxContextEntries))
          const query = String(input.query || '').trim()
          try {
            if (input.platform === 'oopz') {
              if (!input.conversationId) return ''
              return scopedContext(await sourceRows('oopz'),input,limit)
            }
            if (query) {
              const result = await bridgePost('/context', {
                presetId: bridgePresetId,
                sessionId: input.sessionId,
                query,
                limit,
              })
              if (result.text) return result.text
            } else {
              const page = await bridgeListPage({ status: 'active', limit })
              const text = formatBridgeMemories(page.items, limit)
              if (text) return text
            }
          } catch (error) {
            ctx.logger?.warn?.(`[foxy-memory] bridge context failed, falling back to local: ${error instanceof Error ? error.message : String(error)}`)
          }
          return context({ ...input, limit })
        },
        async list(input = {}) {
          try {
            return (await bridgeListPage(input)).items
          } catch (error) {
            ctx.logger?.warn?.(`[foxy-memory] bridge list failed, falling back to local: ${error instanceof Error ? error.message : String(error)}`)
            return list(input)
          }
        },
        async listPage(input = {}) {
          try {
            return await bridgeListPage(input)
          } catch (error) {
            ctx.logger?.warn?.(`[foxy-memory] bridge list failed, falling back to local: ${error instanceof Error ? error.message : String(error)}`)
            lastSyncError = '共享记忆读取失败，正在显示本地记录'
            return {...await listPage(input),fallback:true}
          }
        },
        async search(query, input = {}) {
          try {
            if (input.platform || input.status) {
              return (await bridgeListPage({...input,keyword:query})).items
            }
            const result = await bridgePost('/search', {
              presetId: bridgePresetId,
              query,
              platform: input.platform,
              limit: input.limit || 20,
            })
            return Array.isArray(result.memories) ? result.memories : []
          } catch (error) {
            ctx.logger?.warn?.(`[foxy-memory] bridge search failed, falling back to local: ${error instanceof Error ? error.message : String(error)}`)
            return search(query, input)
          }
        },
        async listPresets() {
          const result = await bridgePost('/presets')
          return {
            presets: Array.isArray(result.presets) ? result.presets : [],
            defaultPreset: result.defaultPreset || '',
            currentPreset: bridgePresetId,
          }
        },
        async linkPreset(presetId) {
          return await persistBridgePreset(presetId)
        },
        async sync() {
          return await syncNow()
        },
        async archive(id) {
          const result = await bridgePost('/archive',{presetId:bridgePresetId,ids:[id]})
          if (!Number(result.archived)) return null
          sourceCache.clear()
          await syncBridge().catch(()=>{})
          return {id,status:'archived'}
        },
        stats() {
          const pending = [...pendingBySession.values()].reduce((sum, list) => sum + list.length, 0)
          const synced = bridgeSummary.syncedAt
            ? { total: bridgeSummary.total, platforms: bridgeSummary.platforms, syncedAt: bridgeSummary.syncedAt }
            : {}
          return { ...stats(), ...synced, provider: 'livingmemory', bridgeUrl, bridgePresetId, pending, lastSyncError:ingestError || lastSyncError }
        },
      })
    : null

  const requested = String(config.provider || (bridgeProvider ? 'livingmemory' : 'local'))
  const active = requested === 'livingmemory' && bridgeProvider ? bridgeProvider : provider

  const disposeLocal = ctx.foxy.registerMemoryProvider('local', async () => provider)
  const disposeBridge = bridgeProvider
    ? ctx.foxy.registerMemoryProvider('livingmemory', async () => bridgeProvider)
    : null
  flushTimer = setInterval(() => { void flushAll() }, flushIntervalMs)
  flushTimer.unref?.()
  let syncTimer
  if (bridgeProvider && active === bridgeProvider) {
    try {
      for (const [key,messages] of JSON.parse(readFileSync(queuePath,'utf8'))) {
        if (Array.isArray(messages) && messages.length) pendingBySession.set(key,messages)
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        const copy = queuePath + '.damaged-' + Date.now()
        copyFileSync(queuePath,copy)
        ingestError = '待写入队列读取异常，原文件已备份，请检查本地记忆目录'
      }
    }
    void syncBridge().catch((error) => ctx.logger?.warn?.(`[foxy-memory] bridge sync failed: ${error instanceof Error ? error.message : String(error)}`))
    syncTimer = setInterval(() => {
      void syncBridge().catch((error) => ctx.logger?.warn?.(`[foxy-memory] bridge sync failed: ${error instanceof Error ? error.message : String(error)}`))
    }, syncIntervalMs)
    syncTimer.unref?.()
  }

  ctx.provide('foxyMemory', active)
  ctx.logger?.info?.(`[foxy-memory] ready; provider=${active.name}; file=${entriesFile}${bridgeUrl ? `; bridge=${bridgeUrl}` : ''}`)

  ctx.route('/api/foxy-memory/stats', ['GET'], async () => {
    await ready
    return json({ ok:true,stats:active.stats() })
  })

  ctx.route('/api/foxy-memory/sync', ['POST'], async () => {
    if (typeof active.sync !== 'function') {
      return json({ ok: false, error: '当前 Provider 不支持手动同步，请切换到 livingmemory Bridge' }, 400)
    }
    const result = await active.sync()
    return json(result.ok ? { ok: true, ...result } : { ok: false, error: result.error }, result.ok ? 200 : 502)
  })

  ctx.route('/api/foxy-memory/presets', ['GET'], async () => {
    if (typeof active.listPresets !== 'function') {
      return json({ ok: false, error: '当前 Provider 不支持 Koishi 预设列表，请切换到 livingmemory Bridge' }, 400)
    }
    return json({ ok: true, ...(await active.listPresets()) })
  })

  ctx.route('/api/foxy-memory/presets/link', ['POST'], async (request) => {
    if (typeof active.linkPreset !== 'function') {
      return json({ ok: false, error: '当前 Provider 不支持预设链接，请切换到 livingmemory Bridge' }, 400)
    }
    const body = await readJsonBody(request)
    const presetId = String(body.presetId || '').trim()
    if (!presetId) return json({ ok: false, error: '缺少 presetId' }, 400)
    return json({ ok: true, ...(await active.linkPreset(presetId)) })
  })

  ctx.route('/api/foxy-memory/list', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const input = {
      presetId: url.searchParams.get('presetId') || undefined,
      platform: url.searchParams.get('platform') || undefined,
      status: url.searchParams.get('status') || 'active',
      keyword: url.searchParams.get('keyword') || undefined,
      page: Number(url.searchParams.get('page')) || 1,
      limit: Number(url.searchParams.get('pageSize')) || 50,
    }
    const page = typeof active.listPage === 'function'
      ? await active.listPage(input)
      : { items: await active.list(input) }
    const items = Array.isArray(page.items) ? page.items : []
    const total = Number(page.total)
    return json({
      ok: true,
      items,
      total: Number.isFinite(total) ? total : items.length,
      fallback:!!page.fallback,
      stats: page.fallback ? {...provider.stats(),lastSyncError} : active.stats(),
    })
  })

  ctx.route('/api/foxy-memory/search', ['GET'], async (request) => {
    const url = new URL(request.url, 'http://localhost')
    const query = url.searchParams.get('q') || ''
    const input = {
      presetId: url.searchParams.get('presetId') || undefined,
      platform: url.searchParams.get('platform') || undefined,
      status: url.searchParams.get('status') || 'active',
      limit: Number(url.searchParams.get('limit')) || 20,
    }
    const items = query ? await active.search(query, input) : []
    return json({ ok: true, items, total: items.length })
  })

  ctx.route('/api/foxy-memory/archive', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    const id = String(body.id || '').trim()
    if (!id) return json({ ok: false, error: '缺少记忆 ID' }, 400)
    if (body.provider && body.provider !== active.name) return json({ok:false,error:'存储方式已变化，请刷新'},409)
    if (active === bridgeProvider && body.presetId && body.presetId !== bridgePresetId) return json({ok:false,error:'预设已变化，请刷新'},409)
    const item = await active.archive(id)
    if (!item) return json({ ok: false, error: '记忆不存在' }, 404)
    return json({ ok: true, item })
  })

  ctx.route('/api/foxy-memory/reload', ['POST'], async () => {
    if (active.name === 'local') await reload()
    return json({ ok: true })
  })

  return {
    provider: active,
    dispose: () => {
      clearInterval(flushTimer)
      clearInterval(syncTimer)
      const pending = Promise.all([writes, flushAll()])
      disposeLocal()
      disposeBridge?.()
      return pending
    },
    reload,
  }
}

