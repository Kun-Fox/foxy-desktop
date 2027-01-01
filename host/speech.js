'use strict'
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const fs = require('node:fs')
const path = require('node:path')
const local = require('./local-speech')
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

function pythonOf(settings) {
  return settings.pythonPath || settings.sttPython || process.env.PYTHON || 'python'
}

async function warm(settings,signal) {
  signal?.throwIfAborted()
  const home=process.env.FOXY_HOME
  if (provider(home,settings)==='sensevoice') {
    return local.request(modelDir(home,settings),pythonOf(settings),{op:'warm'},signal)
  }
}

async function recognize(settings,wav,signal) {
  const home=process.env.FOXY_HOME
  const selected=provider(home,settings)
  if (selected==='none') throw Error('语音识别已关闭')
  if (selected==='sensevoice') {
    try {
      return await local.recognize(home,modelDir(home,settings),pythonOf(settings),wav,!!settings.voiceprintEnabled,signal)
    } catch (error) {
      if (signal?.aborted || Buffer.isBuffer(wav) || settings.sttProvider==='sensevoice') throw error
      const result=await module.exports.recognizeWindows(wav,signal)
      return {...result,provider:'Windows（SenseVoice 异常回退）'}
    }
  }
  return module.exports.recognizeWindows(wav,signal)
}

function settingsFor(home,platform) {
  try {return JSON.parse(fs.readFileSync(path.join(home,'foxy-'+platform,'settings.json'),'utf8'))} catch {return {}}
}

async function manage(home,platform,body) {
  const settings=settingsFor(home,platform)
  return local.manage(home,modelDir(home,settings),pythonOf(settings),body)
}

async function checkSpeech(home, platform) {
  const settings=settingsFor(home,platform)
  const model = modelDir(home, settings)
  const selected = provider(home, settings)
  const python = settings.pythonPath || settings.sttPython || process.env.PYTHON || 'python'
  const ffmpeg = settings.ffmpegPath || process.env.FFMPEG_PATH || 'ffmpeg'
  const checks = []
  if (selected !== 'none') {
    const [audio, recognizer] = await Promise.all([
      probe(ffmpeg,['-version']),
      selected === 'windows' ? probe('powershell.exe',[...speechArgs,'-Check']) : probe(python,['-B','-c','import sherpa_onnx,numpy']),
    ])
    checks.push({label:'FFmpeg', ok:audio})
    if (selected === 'windows') checks.push({label:'Windows 中文离线识别', ok:recognizer})
    else checks.push(
      {label:'Python、numpy 与 sherpa-onnx', ok:recognizer},
      ...['model.int8.onnx','tokens.txt','silero_vad.onnx','campplus.onnx'].map(label=>({label, ok:present(path.join(model,label))})),
    )
  }
  if (platform === 'oopz') {
    checks.push({label:'本地语音服务所用的 Edge', ok:present(process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')})
  }
  return {ok:true, checks, selected, model:selected === 'sensevoice' ? model : ''}
}
module.exports = { recognize, warm, manage, dispose:local.dispose, checkSpeech, recognizeWindows, provider }
