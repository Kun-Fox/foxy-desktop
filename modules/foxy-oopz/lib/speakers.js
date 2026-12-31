// OOPZ exposes account UIDs, while Agora sends numeric audio UIDs.
// The SDK's normalized UserInfo omits pid. Request only the configured IDs.
export async function resolveSpeakers(transport, settings) {
  const deny = [...settings.muteUserIds, ...(settings.listenMode === 'deny' ? settings.listenUserIds : [])]
  const selected = settings.listenMode === 'allow' ? settings.listenUserIds : []
  const ids = [...new Set([...deny, ...selected])].filter(id => !/^\d+$/.test(id))
  const aliases = new Map()
  for (let index = 0; index < ids.length; index += 50) {
    const persons = ids.slice(index, index + 50)
    try {
      const response = await transport.post('/client/v1/person/v1/personInfos',
        { persons, commonIds: [] }, { timeoutMs: 5000 })
      const users = Array.isArray(response) ? response : response?.data
      if (!Array.isArray(users)) continue
      for (const user of users) {
        const uid = String(user?.uid || '')
        const pid = String(user?.pid || user?.personId || '')
        if (persons.includes(uid) && /^[1-9]\d*$/.test(pid)) aliases.set(uid, pid)
      }
    } catch { /* Keep unmatched identities explicit. */ }
  }
  const unresolved = ids.filter(id => !aliases.has(id))
  const blocked = unresolved.some(id => deny.includes(id))
  const warning = blocked ? '部分静音或拒绝名单无法匹配，已暂停转写。请改用下方的语音数字 ID。'
    : unresolved.length ? '部分成员无法匹配，仅处理已匹配的成员。可改用下方的语音数字 ID。'
    : settings.listenMode === 'allow' && !selected.length ? '允许名单为空，当前不会转写任何成员。' : ''
  const matches = (items, id) => items.some(uid => uid === id || aliases.get(uid) === id)
  return {
    warning,
    accepts(value, self) {
      const id = String(value || '')
      if (!id || id === String(self) || id === settings.personUid || blocked || matches(deny, id)) return false
      return settings.listenMode !== 'allow' || matches(selected, id)
    },
  }
}
