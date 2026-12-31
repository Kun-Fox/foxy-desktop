'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { inspectAccount, registerAccount } = require('../host/account')

test('account probes distinguish expiry from outages and avoid redirects', async () => {
  const fixtures = [
    ['bili', { code: 0, data: { isLogin: true } }, 'valid'],
    ['bili', { code: -101 }, 'expired'],
    ['bili', { code: -412 }, 'unknown'],
    ['weibo', { ok: 1, data: { login: true } }, 'valid'],
    ['weibo', { ok: 1, data: { login: false } }, 'expired'],
    ['weibo', { ok: 0 }, 'unknown'],
  ]
  for (const [platform, body, state] of fixtures) {
    const result = await inspectAccount(platform, 'fixture', async (url, options) => {
      assert.equal(options.redirect, 'manual')
      assert.equal(options.headers.cookie, 'fixture')
      return Response.json(body)
    })
    assert.equal(result, state)
    assert.equal(await inspectAccount(platform, 'fixture', async () => { throw Error('offline') }), 'unknown')
    assert.equal(await inspectAccount(platform, 'fixture', async () => new Response('blocked', {status:403})), 'unknown')
  }
})

test('account checks coalesce, expire on cookie change and never expose credentials', async () => {
  let cookie = 'fixture'
  let count = 0
  let handle
  registerAccount({route: (_, __, fn) => { handle = fn }}, 'bili', () => cookie, async () => {
    count++
    return 'valid'
  })
  const read = () => handle({method:'GET'}).then(r => r.json())
  const results = await Promise.all([read(), read(), read()])
  assert.equal(count, 1)
  assert.equal(results[0].state, 'valid')
  assert.ok(!JSON.stringify(results).includes('fixture'))
  await read()
  assert.equal(count, 1)
  cookie = 'changed'
  await read()
  assert.equal(count, 2)
  cookie = ''
  assert.equal((await read()).state, 'empty')
  assert.equal(count, 2)
})
