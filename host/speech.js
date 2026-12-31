'use strict'
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const fs = require('node:fs')
const path = require('node:path')
const execute = promisify(execFile)

function present(file) {
  try { const info = fs.statSync(file); return info.isFile() && info.size > 0 } catch { return false }
}

async function probe(command, args) {
  try {
    await execute(command, args, { timeout: 8000, maxBuffer: 256 * 1024, windowsHide: true })
    return true
  } catch { return false }
}

const speechArgs = ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'recognize.ps1')]

function modelDir(home, settings) {
  return String(settings.sttModelDir || '').trim() || path.join(home, 'speech-to-text','sensevoice','models','sensevoice-onnx')
}

function provider(home, settings) {
  if (['windows', 'sensevoice', 'none'].includes(settings.sttProvider)) return settings.sttProvider
  const dir = modelDir(home, settings)
  return ['model.int8.onnx','tokens.txt'].every(name => present(path.join(dir,name))) ? 'sensevoice' : 'windows'
}

async function recognizeWindows(wav, signal) {
  try {
    const { stdout } = await execute('powershell.exe',[...speechArgs,'-File',wav], {
      timeout: 60000, windowsHide:true, signal,
    })
    return JSON.parse(stdout.trim())
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('Windows 本地识别失败，请检查简体中文语音包或切换到 SenseVoice')
  }
}

async function checkSpeech(home, platform) {
  let settings = {}
  try {
    settings = JSON.parse(fs.readFileSync(path.join(home, 'foxy-' + platform, 'settings.json'), 'utf8'))
  } catch {}
  const model = modelDir(home, settings)
  const selected = provider(home, settings)
  const python = settings.pythonPath || settings.sttPython || process.env.PYTHON || 'python'
  const ffmpeg = settings.ffmpegPath || process.env.FFMPEG_PATH || 'ffmpeg'
  const checks = []
  if (selected !== 'none') {
    const [audio, recognizer] = await Promise.all([
      probe(ffmpeg,['-version']),
      selected === 'windows' ? probe('powershell.exe',[...speechArgs,'-Check']) : probe(python,['-B','-c','import sherpa_onnx']),
    ])
    checks.push({label:'FFmpeg', ok:audio})
    if (selected === 'windows') checks.push({label:'Windows 中文离线识别', ok:recognizer})
    else checks.push(
      {label:'Python 与 sherpa-onnx', ok:recognizer},
      ...['model.int8.onnx','tokens.txt'].map(label=>({label, ok:present(path.join(model,label))})),
    )
  }
  if (platform === 'oopz') {
    checks.push({label:'本地语音服务所用的 Edge', ok:present(process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')})
  }
  return {ok:true, checks, selected, model:selected === 'sensevoice' ? model : ''}
}
module.exports = { checkSpeech, recognizeWindows, provider }
