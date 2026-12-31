'use strict'

const endpoints = {
  bili: 'https://api.bilibili.com/x/web-interface/nav',
  weibo: 'https://m.weibo.cn/api/config',
}

async function inspectAccount(platform, cookie, request = fetch) {
  if (!cookie?.trim()) return 'empty'
  const url = endpoints[platform]
  if (!url) throw new Error('未知平台')
  try {
    const response = await request(url, {
      redirect: 'manual', signal: AbortSignal.timeout(9000),
      headers: {
        accept: 'application/json', cookie, referer: platform === 'bili' ? 'https://www.bilibili.com/' : 'https://m.weibo.cn/',
        'user-agent': platform === 'bili' ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
          : 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
      },
    })
    if (response.status === 401) return 'expired'
    if (!response.ok) return 'unknown'
    const { data, code, ok } = await response.json()
    if (platform === 'bili') {
      if (code === -101 || (code === 0 && data?.isLogin === false)) return 'expired'
      if (code === 0 && data?.isLogin === true) return 'valid'
    } else {
      if (ok === -100) return 'expired'
      if (ok === 1 && [false, 0, '0'].includes(data?.login)) return 'expired'
      if (ok === 1 && ([true, 1, '1'].includes(data?.login) || Number(data?.uid) > 0)) return 'valid'
    }
  } catch {}
  return 'unknown'
}

function registerAccount(ctx, platform, getCookie, inspect = inspectAccount) {
  let cache
  async function check(force = false) {
    const cookie = getCookie()
    if (!cookie) { cache = null; return { state: 'empty', checkedAt: null } }
    if (cache?.cookie === cookie) {
      if (cache.pending) return cache.pending
      const age = Date.now() - cache.value.checkedAt
      if (age < (force ? 5000 : cache.value.state === 'unknown' ? 60000 : 600000)) return cache.value
    }
    const current = cache = { cookie }
    current.pending = inspect(platform, cookie).then(state => {
      if (cache !== current || getCookie() !== cookie) return check()
      current.pending = null
      return current.value = { state, checkedAt: Date.now() }
    })
    return current.pending
  }
  ctx.route('/api/foxy-' + platform + '/account', ['GET','POST'], async req =>
    Response.json({ ok: true, ...await check(req.method === 'POST') }, { headers: { 'cache-control': 'no-store' } }))
}

module.exports = { inspectAccount, registerAccount }
