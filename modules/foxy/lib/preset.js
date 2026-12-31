import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'


const PACKAGE_PRESET = fileURLToPath(new URL('../presets/foxy3.yml', import.meta.url))

/**
 * Headings that belong to the character, not to the QQ runtime. A Character
 * preset (ChatLuna) contains both; chat uses only the former.
 */
const DEFAULT_KEEP_HEADINGS = [
  '基本设定',
  '详细设定',
  '真实身世',
  '语言风格',
  '发言风格',
  '情境',
  '群友的共同特点',
  '边界',
]

/**
 * Headings that are explicitly runtime/tool/memory material. They are dropped
 * even when a user adds a broad keep list.
 */
const DEFAULT_DROP_HEADINGS = [
  '好感度',
  '工具',
  '动作',
  '输出',
  '状态',
  '群友名单',
  '群友id',
  '名词',
  '记忆',
  '格式',
  'character_reply',
  'affinity',
  'toolbox',
  'mute',
]

const DROP_LINE = /(character_reply|affinity_|affinity\b|toolbox_|mute_keyword|<status>|<think>|<actions>|<output>)/i

function topLevelValue(text, key) {
  const match = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(text)
  if (!match) return ''
  return match[1].trim().replace(/^["']|["']$/g, '')
}

function topLevelListFirst(text, key) {
  const match = new RegExp(`^${key}:[ \\t]*\\r?\\n[ \\t]+-[ \\t]*(.+)$`, 'm').exec(text)
  return match ? match[1].trim().replace(/^["']|["']$/g, '') : ''
}

function blockText(text, key) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const start = lines.findIndex(line => line.startsWith(key + ':'))
  if (start < 0) return ''

  const header = lines[start].trim()
  const inline = header.slice(header.indexOf(':') + 1).trim()
  if (inline && !/^[|>][+-]?(?:\s+#.*)?$/.test(inline)) return inline.replace(/^["']|["']$/g, '')

  const raw = []
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.trim() === '') {
      raw.push('')
      continue
    }
    if (!/^\s/.test(line)) break
    raw.push(line)
  }
  while (raw.length && raw[raw.length - 1] === '') raw.pop()
  if (!raw.length) return ''

  const indents = raw.filter((line) => line.trim()).map((line) => /^\s*/.exec(line)[0].length)
  const min = indents.length ? Math.min(...indents) : 0
  return raw.map((line) => line.slice(Math.min(min, line.length))).join('\n').trim()
}

function splitSections(body) {
  const blocks = []
  let current = { title: '', lines: [] }
  for (const line of body.split(/\r?\n/)) {
    const heading = /^#{1,4}\s+(.+?)\s*$/.exec(line)
    if (heading) {
      if (current.title || current.lines.some((entry) => entry.trim())) blocks.push(current)
      current = { title: heading[1].trim(), lines: [line] }
    } else {
      current.lines.push(line)
    }
  }
  if (current.title || current.lines.some((entry) => entry.trim())) blocks.push(current)
  return blocks
}

function matchesHeading(title, list) {
  const normalized = title.toLowerCase().replace(/\s+/g, '')
  return list.some((entry) => normalized.includes(entry.toLowerCase().replace(/\s+/g, '')))
}

function cleanNoise(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => !DROP_LINE.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Project a ChatLuna Character `system` block into a persona.
 *
 * The projection is intentionally conservative: if the source has headings,
 * only character headings are kept. If it has no headings, obvious runtime
 * lines are removed and the rest is kept.
 */
export function projectPersona(body, options = {}) {
  const source = String(body || '').trim()
  if (!source) return ''

  const keep = Array.isArray(options.keepHeadings) && options.keepHeadings.length
    ? options.keepHeadings
    : DEFAULT_KEEP_HEADINGS
  const drop = Array.isArray(options.dropHeadings) && options.dropHeadings.length
    ? options.dropHeadings
    : DEFAULT_DROP_HEADINGS

  const blocks = splitSections(source)
  const hasHeadings = blocks.some((block) => block.title)
  if (!hasHeadings) return cleanNoise(source)

  const kept = blocks.filter((block) => {
    if (!block.title) return true
    if (matchesHeading(block.title, drop)) return false
    return matchesHeading(block.title, keep)
  })

  const text = kept.map((block) => block.lines.join('\n').trim()).filter(Boolean).join('\n\n')
  return cleanNoise(text)
}

function expandPath(path) {
  if (!path) return ''
  const value = path.replace(/^~(?=$|[\\/])/, homedir())
  return isAbsolute(value) ? value : resolve(value)
}

function presetCandidates(config) {
  const id = String(config.presetId || config.id || 'foxy3')
  if (/[\\/:]/.test(id) || id === '.' || id === '..') throw new Error('无效的角色预设名称')
  const home = process.env.FOXY_HOME
  const candidates = []
  if (config.presetPath) candidates.push(expandPath(config.presetPath))
  if (process.env.FOXY_PRESET_PATH) candidates.push(expandPath(process.env.FOXY_PRESET_PATH))
  for (const ext of ['.yml','.yaml']) {
    if (config.presetsDir) candidates.push(join(expandPath(config.presetsDir), id + ext))
    candidates.push(join(home, 'foxy', 'presets', id + ext))
  }
  candidates.push(PACKAGE_PRESET)
  return [...new Set(candidates.filter(Boolean))]
}

/**
 * Read and normalize a Foxy persona.
 *
 * Supports both formats:
 *   - foxy-persona: top-level `persona: |`
 *   - chatluna-character: top-level `system: |` (projected)
 */
export function readPersona(config = {}) {
  const errors = []
  for (const path of presetCandidates(config)) {
    let text
    try {
      text = readFileSync(path, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') errors.push(`${path}: ${error.message}`)
      continue
    }

    const persona = blockText(text, 'persona')
    if (persona) {
      return {
        path,
        format: 'foxy-persona',
        name: topLevelValue(text, 'name') || config.presetId || 'foxy3',
        nickName: topLevelListFirst(text, 'nick_name') || topLevelValue(text, 'nick_name'),
        text: persona.trim(),
      }
    }

    const system = blockText(text, 'system')
    if (system) {
      const projected = projectPersona(system, config)
      if (projected) {
        return {
          path,
          format: 'chatluna-character',
          name: topLevelValue(text, 'name') || config.presetId || 'foxy3',
          nickName: topLevelListFirst(text, 'nick_name') || topLevelValue(text, 'nick_name'),
          text: projected,
        }
      }
    }

    errors.push(`${path}: no persona/system block`)
  }

  throw new Error(
    `[foxy] could not read persona. Tried:\n${presetCandidates(config).join('\n')}` +
      (errors.length ? `\n${errors.join('\n')}` : ''),
  )
}

