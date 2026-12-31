// Match the emotion precedence and default prosody of chatluna-foxy-tts.
const styles = [
  ['angry', /生气|过分|讨厌|气死|烦|不许/],
  ['sad', /难过|伤心|哭|对不起|失落|委屈/],
  ['embarrassed', /害羞|才不是|别看我|脸红|哼/],
  ['affectionate', /抱抱|亲亲|想你|陪你|贴贴|喵|嘛|人家/],
  ['cheerful', /哈哈|开心|太好|耶|厉害|喜欢|笑|棒/],
  ['serious', /认真|注意|必须|重要|记住|警告/],
]

function xml(value) {
  return String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

function percent(n) { return (n >= 0 ? '+' : '') + n + '%' }

export function azureSsml(s, text) {
  const detected = s.azureAutoEmotion && styles.find(([, pattern]) => pattern.test(text))
  const style = detected ? detected[0] : s.azureStyle
  const role = s.azureRole ? ' role="' + xml(s.azureRole) + '"' : ''
  let speech = '<prosody rate="' + percent(s.azureRate) + '" pitch="' + percent(s.azurePitch) +
    '" volume="' + percent(s.azureVolume) + '">' + xml(text) + '</prosody>'
  if (style && style !== 'general') {
    speech = '<mstts:express-as style="' + xml(style) + '" styledegree="' +
      s.azureDegree.toFixed(2) + '"' + role + '>' + speech + '</mstts:express-as>'
  }
  return '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" ' +
    'xmlns:mstts="http://www.w3.org/2001/mstts" xml:lang="zh-CN">' +
    '<voice name="' + xml(s.azureVoice) + '">' + speech + '</voice></speak>'
}

export async function azureAudio(settings, text, signal, request = fetch) {
  const { azureKey, azureRegion } = settings
  if (!azureKey) throw new Error('请填写 Azure 语音密钥')
  if (!/^[a-z][a-z0-9]{1,48}$/.test(azureRegion)) throw new Error('请填写 Azure 区域代码，例如 eastasia')
  const timeout = AbortSignal.timeout(60000)
  const url = 'https://' + azureRegion + '.tts.speech.microsoft.com/cognitiveservices/v1'
  let data
  try {
    const response = await request(url, {
      method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal,timeout]) : timeout,
      headers: {
        'Ocp-Apim-Subscription-Key': azureKey,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'riff-48khz-16bit-mono-pcm',
        'User-Agent': 'FoxyDesktop',
      },
      body: azureSsml(settings, text),
    })
    if (!response.ok) {
      const hint = {400:'请检查音色与风格',401:'请检查密钥和区域',403:'请检查权限或配额',429:'请求过多或配额不足'}
      throw new Error('Azure 语音合成失败 HTTP ' + response.status + '，' + (hint[response.status] || '请稍后重试'))
    }
    data = Buffer.from(await response.arrayBuffer())
  } catch (error) {
    if (signal?.aborted) throw new Error('通话已停止，取消合成')
    if (timeout.aborted) throw new Error('Azure 语音合成超时')
    if (error.message?.startsWith('Azure 语音合成失败 HTTP ')) throw error
    throw new Error('Azure 语音连接失败，请检查网络与区域')
  }
  if (data.length <= 44 || data.toString('ascii',0,4) !== 'RIFF' || data.toString('ascii',8,12) !== 'WAVE') {
    throw new Error('Azure 未返回有效的 WAV 音频')
  }
  return data
}
