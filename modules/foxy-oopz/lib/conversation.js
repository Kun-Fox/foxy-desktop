// Match only configured names. Never use unconstrained edit distance on short words.
const compact = text => String(text).normalize('NFKC').toLowerCase().replace(/[\p{P}\s]+/gu, '')
const foxySounds = /(?:^|[^a-z])(?:fox(?:y|ie|ee|i|ey)?|foks[iey]|faxi|focksy)(?![a-z])|[佛弗福富浮夫付伏傅扶符斧][克科可客颗柯][西希溪熙茜锡兮吸惜系]|福克斯|佛克斯|小狐狸/

// Two-syllable homophones are also ordinary words. Accept only a direct address.
const address = /^(?:嗨|嘿|喂|你好)?(?:佛系|佛西|福西|福喜|福希|福兮)(?:$|你好|你在|在吗|帮我|我想问|听得到|出来|停一下|别说了)/

export function wakeMatch(settings, text) {
  const value = compact(text)
  const latin = String(text).normalize('NFKC').toLowerCase().replace(/\bf\s*o\s*x\s*y\b/g, 'foxy')
  for (const word of settings.triggerWords) {
    const key = compact(word)
    if (!key) continue
    if (key !== 'foxy' && value.includes(key)) return true
    if (key === 'foxy' && (/(?:^|[^a-z])foxy(?![a-z])/.test(latin) ||
        (settings.fuzzyWake && (foxySounds.test(latin) || foxySounds.test(value) || address.test(value))))) return true
  }
  return false
}

export function speakerName(settings, uid) {
  for (const line of settings.speakerNames.split('\n')) {
    const pair = line.match(/^\s*(\d+)\s*[=：:]\s*(.{1,32}?)\s*$/)
    if (pair && pair[1] === uid) return pair[2]
  }
  return 'OOPZ ' + uid
}

// One conversation per call. A follow-up belongs only to the member who woke Foxy.
export function conversation(settings, respond, onError, now = Date.now) {
  let focus = '', until = 0, nextAt = 0, timer, current, pending
  let speaking = [], processing = false, closed = false
  const extend = () => { until = now() + settings.followupSeconds * 1000 }
  const eligible = uid => settings.replyMode === 'all' || (uid === focus && now() < until)
  const holdsFloor = uid => settings.replyMode === 'natural' || uid === pending?.uid || eligible(uid)
  function interrupt() {
    if (current) nextAt = 0
    current?.cancel.abort()
    current = null
  }
  function schedule() {
    clearTimeout(timer)
    if (closed || current || !pending || processing || speaking.some(holdsFloor)) return
    timer = setTimeout(async () => {
      const task = current = { ...pending, cancel: new AbortController(), phase: '思考中' }
      pending = null
      nextAt = now() + settings.replyCooldownMs
      try {
        await respond(task)
        if (current === task && task.uid === focus) extend()
      } catch (e) {
        if (!task.cancel.signal.aborted) onError(e)
      } finally {
        if (current === task) { current = null; schedule() }
      }
    }, Math.max(0, pending.readyAt - now(), nextAt - now()))
  }
  return {
    activity(ids, busy) {
      if (closed) return
      speaking = ids
      processing = busy
      if (settings.interruptible && current && ids.some(uid => uid === current.uid || eligible(uid))) interrupt()
      schedule()
    },
    hear(uid, text, speaker) {
      if (closed || !settings.replyEnabled || settings.replyMode === 'off') return '自动回复关闭'
      const wake = wakeMatch(settings, text)
      const ambient = !wake && !eligible(uid)
      if (ambient && settings.replyMode !== 'natural') return '未唤醒'
      if (ambient && ((pending && !pending.ambient) || (current && current.uid !== uid))) return '正在与他人对话'
      const command = compact(text)
      const stop = command.match(/(?:先别说了|别说了|停一下|等一下|暂停|安静|闭嘴|stop|停)$/)
      if (stop && (!stop.index || (wake && stop.index <= 5))) {
        pending = null
        interrupt()
        focus = ''
        schedule()
        return '停止指令'
      }
      if (wake || settings.replyMode === 'all') focus = uid
      if (!ambient) extend()
      if (settings.interruptible) interrupt()
      pending = {uid, wake, ambient, text, speaker, readyAt: now() + (wake && compact(text).length <= 5 ? 650 : 180)}
      schedule()
      return wake ? '命中唤醒词' : ambient ? '模型判断' : settings.replyMode === 'all' ? '直接对话' : '连续追问'
    },
    status() {
      return { phase: current?.phase || (processing ? '识别中' : speaking.length ? '聆听中' : pending ? '等待接话' : '等待发言'),
        focus: settings.replyMode !== 'all' && now() < until ? focus : '' }
    },
    reset() {
      pending = null
      focus = ''
      speaking = []
      processing = false
      nextAt = 0
      clearTimeout(timer)
      interrupt()
    },
    close() { closed = true; this.reset() },
  }
}
