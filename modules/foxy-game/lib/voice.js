import speech from '../../../host/speech.js'
import { randomUUID } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gameHome } from './settings.js'
import { runPowerShell, scriptsDir } from './capture.js'

const execFileAsync = promisify(execFile)

function ffmpegPath(settings) {
  return settings.ffmpegPath || process.env.FFMPEG_PATH || 'ffmpeg'
}

function ffplayPath(settings) {
  const ffmpeg = ffmpegPath(settings)
  if (/ffmpeg(\.exe)?$/i.test(ffmpeg)) return ffmpeg.replace(/ffmpeg(\.exe)?$/i, 'ffplay$1')
  return 'ffplay'
}

async function playWav(settings, path, signal) {
  try {
    await execFileAsync(ffplayPath(settings), ['-nodisp', '-autoexit', '-loglevel', 'error', path], {
      signal, timeout: 120000,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    })
    return
  } catch (error) {
    signal.throwIfAborted()
    const safe = String(path).replace(/'/g, "''")
    await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command', `(New-Object System.Media.SoundPlayer '${safe}').PlaySync()`,
    ], { signal, timeout: 120000, windowsHide: true, maxBuffer: 1024 * 1024 }).catch(() => {
      throw new Error(`无法播放 TTS 音频：${error instanceof Error ? error.message : String(error)}`)
    })
  }
}

export function parseMeanVolume(text) {
  const match = String(text || '').match(/mean_volume:\s*(-?[\d.]+)\s*dB/i)
  return match ? Number(match[1]) : null
}

async function meanVolume(settings, path, signal) {
  const exe = ffmpegPath(settings)
  let text = ''
  try {
    const result = await execFileAsync(exe, ['-hide_banner', '-i', path, '-af', 'volumedetect', '-f', 'null', '-'], {
      signal, timeout: 30000,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    })
    text = String(result?.stderr || '')
  } catch (error) {
    text = String(error?.stderr || error?.message || '')
  }
  return parseMeanVolume(text)
}

export function parseDshowDevices(text) {
  const devices = []
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = line.match(/"([^"]+)"\s+\(audio\)/)
    if (match && !devices.includes(match[1])) devices.push(match[1])
  }
  return devices
}

export class GameVoice {
  constructor(ctx = {}) {
    this.ctx = ctx
    this.controller = new AbortController()
    this.speaking = false
    this.settings = null
    this.running = false
    this.recording = null
    this.hotkeyProcess = null
    this.overlayProcess = null
    this.pollTimer = null
    this.callback = null
    this.flagBase = join(gameHome(), 'ptt')
    this.overlayFile = join(gameHome(), 'overlay.txt')
  }

  async listDevices(settings = this.settings) {
    const exe = ffmpegPath(settings || {})
    let text = ''
    try {
      const result = await execFileAsync(exe, ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'], {
        timeout: 15000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
      })
      text = String(result?.stderr || result?.stdout || '')
    } catch (error) {
      text = String(error?.stderr || error?.message || '')
    }
    return parseDshowDevices(text)
  }

  async start(settings, onTranscript) {
    await this.stop()
    const signal = this.controller.signal
    this.settings = settings
    this.callback = onTranscript
    this.running = true
    await mkdir(gameHome(), { recursive: true })
    await rm(`${this.flagBase}.down`, { force: true }).catch(() => {})
    await rm(`${this.flagBase}.stop`, { force: true }).catch(() => {})
    signal.throwIfAborted()
    if (settings.overlayEnabled) await this.startOverlay(signal)
    signal.throwIfAborted()
    if (!settings.voiceEnabled) return { ok: true, overlayOnly: true }
    this.hotkeyProcess = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(scriptsDir(), 'hotkey.ps1'), '-FlagFile', this.flagBase, '-Key', settings.pttKey || 'F8'],
      { windowsHide: true, stdio: 'ignore' },
    )
    this.hotkeyProcess.on('error', (error) => this.ctx.logger?.warn?.(`[foxy-game] hotkey failed: ${error.message}`))
    let wasDown = false
    let polling = false
    this.pollTimer = setInterval(async () => {
      if (polling || signal.aborted) return
      polling = true
      try {
        const down = await readFile(this.flagBase + '.down', 'utf8').then(() => true).catch(() => false)
        if (signal.aborted || down === wasDown) return
        wasDown = down
        if (down) await this.startRecording(signal)
        else await this.stopRecording(signal)
      } catch (error) {
        if (!signal.aborted) this.ctx.logger?.warn?.('[foxy-game] 语音处理失败 ' + error.message)
      } finally { polling = false }
    }, 90)
    return { ok: true, hotkey: settings.pttKey || 'F8', micDevice: settings.micDevice || '' }
  }

  async startOverlay(signal) {
    if (this.overlayProcess) return
    await writeFile(this.overlayFile, '', 'utf8')
    signal.throwIfAborted()
    this.overlayProcess = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', join(scriptsDir(), 'overlay.ps1'), '-TextFile', this.overlayFile],
      { windowsHide: true, stdio: 'ignore' },
    )
    this.overlayProcess.on('error', (error) => this.ctx.logger?.warn?.(`[foxy-game] overlay failed: ${error.message}`))
  }

  releaseSpeech() {
    clearTimeout(this.speechTimer)
    this.speechSession?.abort()
    this.speechSession = null
  }

  prepareSpeech() {
    clearTimeout(this.speechTimer)
    if (!this.speechSession) {
      const session = this.speechSession = new AbortController()
      speech.warm(this.settings,session.signal).catch(()=>{
        if (!session.signal.aborted) this.ctx.logger?.warn?.('SenseVoice 预加载失败')
      })
    }
    this.scheduleRelease(120000)
  }

  scheduleRelease(ms=60000) {
    clearTimeout(this.speechTimer)
    this.speechTimer = setTimeout(()=>this.releaseSpeech(),ms)
    this.speechTimer.unref()
  }

  async startRecording(signal = this.controller.signal) {
    if (this.recording || !this.settings) return
    if (!this.settings.micDevice) {
      this.ctx.logger?.warn?.('[foxy-game] micDevice is empty; cannot record push-to-talk')
      return
    }
    signal.throwIfAborted()
    this.prepareSpeech()
    const path = join(gameHome(), 'ptt-' + randomUUID() + '.wav')
    const args = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'dshow', '-i', `audio=${this.settings.micDevice}`,
      '-t', '60', '-ac', '1', '-ar', '16000', path,
    ]
    const child = spawn(ffmpegPath(this.settings), args, { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
    child.stdin?.on('error', () => {})
    const exited = new Promise((resolve) => child.once('close', resolve))
    this.recording = { child, path, exited, startedAt: Date.now() }
    child.on('error', (error) => this.ctx.logger?.warn?.(`[foxy-game] ffmpeg record failed: ${error.message}`))
  }

  async stopRecording(signal = this.controller.signal) {
    const current = this.recording
    if (!current) return
    this.recording = null
    this.scheduleRelease()
    try {
      current.child.stdin?.write('q\n')
      const graceful = await Promise.race([
        current.exited.then(() => true),
        new Promise(resolve => setTimeout(() => resolve(false), 1500)),
      ])
      if (!graceful) {
        current.child.kill()
        await current.exited
      }
      signal.throwIfAborted()
      const info = await stat(current.path).catch(() => null)
      if (!info || info.size < 1024 || Date.now() - current.startedAt < 250) return
      const level = await meanVolume(this.settings, current.path, signal)
      signal.throwIfAborted()
      if (level !== null && level < Number(this.settings?.pttMinVolumeDb ?? -45)) return
      const text = await this.transcribe(current.path, signal)
      if (text && this.callback && !signal.aborted) await this.callback(text)
    } finally {
      await rm(current.path, {force:true}).catch(() => {})
    }
  }

  async transcribe(path, signal) {
    const result=await speech.recognize(this.settings,path,signal)
    return result.parts?.map(part=>part.name ? part.name + '：' + part.text : part.text).join(' ') || result.text
  }

  async showText(text, settings = this.settings) {
    const value = String(text || '').trim()
    if (!value) return { ok: true, skipped: true }
    if (settings?.overlayEnabled) {
      await writeFile(this.overlayFile, value, 'utf8').catch(() => {})
    }
    return { ok: true }
  }

  async gptSoVits(text, config = {}, signal = this.controller.signal) {
    const value = String(text || '').trim()
    if (!value) return { ok: true, skipped: true }
    const base = String(config.ttsBaseUrl || 'http://127.0.0.1:9880').replace(/\/+$/, '')
    const refAudio = String(config.ttsRefAudio || '').trim()
    if (!refAudio) throw new Error('GPT-SoVITS 需要先填写参考音频路径')
    const body = {
      text: value,
      text_lang: config.ttsTextLang || 'zh',
      ref_audio_path: refAudio,
      prompt_text: config.ttsPromptText || '',
      prompt_lang: config.ttsPromptLang || 'zh',
      text_split_method: 'cut5',
      batch_size: 1,
      media_type: 'wav',
      streaming_mode: false,
    }
    const timeout = Math.max(5000, Number(config.ttsTimeoutMs) || 60000)
    const response = await fetch(`${base}/tts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(`GPT-SoVITS HTTP ${response.status}${detail ? `：${detail.slice(0, 180)}` : ''}`)
    }
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length < 128) throw new Error('GPT-SoVITS 返回的音频为空')
    const path = join(gameHome(), `tts-${Date.now()}.wav`)
    await writeFile(path, bytes)
    try {
      await playWav(config, path, signal)
    } finally {
      await rm(path, { force: true }).catch(() => {})
    }
    return { ok: true, provider: 'gpt-sovits', bytes: bytes.length }
  }

  async speak(text, settings = this.settings) {
    const signal = this.controller.signal
    if (this.speaking) return { ok:true, skipped:true, reason:'正在播报' }
    this.speaking = true
    try {
      return await this.playSpeech(text, settings, signal)
    } catch (error) {
      if (signal.aborted) return {ok:true, cancelled:true}
      throw error
    } finally {
      if (this.controller.signal === signal) this.speaking = false
    }
  }

  async playSpeech(text, settings, signal) {
    const value = String(text || '').trim()
    if (!value) return { ok: true, skipped: true }
    const config = settings || this.settings || {}
    await this.showText(value, config)
    signal.throwIfAborted()
    if (config.ttsProvider === 'none') return { ok: true, provider: 'none' }
    if (config.ttsProvider === 'azure') {
      const {loadSettings}=await import('../../foxy-oopz/lib/settings.js')
      const {azureAudio}=await import('../../foxy-oopz/lib/azure.js')
      const bytes=await azureAudio(loadSettings(),value,signal)
      const file=join(gameHome(),'tts-'+randomUUID()+'.wav')
      try {
        await writeFile(file,bytes)
        await playWav(config,file,signal)
      } finally { await rm(file,{force:true}).catch(()=>{}) }
      return {ok:true,provider:'azure'}
    }
    if (config.ttsProvider === 'gpt-sovits') {
      try {
        return await this.gptSoVits(value, config, signal)
      } catch (error) {
        signal.throwIfAborted()
        this.ctx.logger?.warn?.(`[foxy-game] GPT-SoVITS TTS failed: ${error instanceof Error ? error.message : String(error)}`)
        if (config.ttsFallback === false) throw error
      }
    }
    await runPowerShell('speak.ps1', ['-Text', value], { signal, timeoutMs: 120000 })
    return { ok: true, provider: 'sapi' }
  }

  async stop() {
    this.controller.abort()
    this.releaseSpeech()
    this.controller = new AbortController()
    this.speaking = false
    this.callback = null
    this.running = false
    if (this.pollTimer) clearInterval(this.pollTimer)
    this.pollTimer = null
    const pending = this.recording
    this.recording = null
    if (pending) {
      pending.child.kill()
      await pending.exited
      await rm(pending.path, {force:true}).catch(() => {})
    }
    await writeFile(`${this.flagBase}.stop`, '1', 'utf8').catch(() => {})
    if (this.hotkeyProcess) this.hotkeyProcess.kill()
    if (this.overlayProcess) this.overlayProcess.kill()
    this.hotkeyProcess = null
    this.overlayProcess = null
    await rm(`${this.flagBase}.down`, { force: true }).catch(() => {})
  }
}
