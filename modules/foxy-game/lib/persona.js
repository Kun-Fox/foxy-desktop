import { readPersona } from '../../foxy/lib/preset.js'
import { join } from 'node:path'

const DEFAULT_PERSONA = '你是 Foxy，一只陪 kunfox 打游戏的狐狸。说话自然、随性，像一个真实的人，不要像客服或说明书。'
const MAX_PERSONA_CHARS = 4000

export function presetsDir() {
  return join(process.env.FOXY_HOME, 'foxy', 'presets')
}

export async function loadPersona(settings = {}) {
  const presetId = String(settings.personaPresetId || 'foxy3').replace(/\.ya?ml$/i, '').trim() || 'foxy3'
  try {
    return readPersona({presetId}).text.slice(0, MAX_PERSONA_CHARS)
  } catch {
    return DEFAULT_PERSONA
  }
}

export function withPersona(systemPrompt, persona) {
  const identity = String(persona || '').trim()
  if (!identity) return systemPrompt
  return `${systemPrompt}\n\n角色口吻与背景（遵守上面的格式和操作规则；不要复述设定）：\n${identity}`
}

export const internals = { DEFAULT_PERSONA, MAX_PERSONA_CHARS }
