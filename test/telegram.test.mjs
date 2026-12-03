import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { configureBot, processUpdate, sendConfirmation, sendConfirmedAppointment, verifyInitData } from '../telegram.mjs'

const token = '12345:test_token'
const appUrl = 'https://artforms.example/'

function signedData(fields = {}) {
  const params = new URLSearchParams({
    user: '{"id":300000000099,"first_name":"Анна","username":"anna_test"}',
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: 'sample',
    signature: 'sample_signature',
    ...fields,
  })
  const entries = Array.from(params, ([key, value]) => `${key}=${value}`).sort().join('\n')
  const secret = createHmac('sha256', 'WebAppData').update(token).digest()
  params.set('hash', createHmac('sha256', secret).update(entries).digest('hex'))
  return params
}

test('Telegram identity preserves large numeric IDs and Unicode names', () => {
  assert.deepEqual(verifyInitData(signedData().toString(), token), {
    id: 300000000099, first_name: 'Анна', username: 'anna_test',
  })
})

test('Telegram identity rejects stale, future, altered and ambiguous data', () => {
  const now = Math.floor(Date.now() / 1000)
  for (const authDate of [now - 3601, now + 61]) {
    assert.throws(() => verifyInitData(signedData({ auth_date: authDate }).toString(), token), /истекло/)
  }
  const initData = signedData()
  initData.append('user', '{"id":123}')
  assert.throws(() => verifyInitData(initData.toString(), token), /Неверные данные/)
  initData.set('user', '{"id":123}')
  assert.throws(() => verifyInitData(initData.toString(), token), /Подпись/)
  assert.throws(() => verifyInitData(signedData().toString(), '12345:other_token'), /Подпись/)
})

test('private /start opens the three public Mini App routes', async t => {
  const fetch = t.mock.method(globalThis, 'fetch',
    async () => Response.json({ ok: true, result: true }))
  const privateChat = { id: 20, type: 'private' }
  await processUpdate(token, { message: { text: '/start', chat: { id: -20, type: 'group' } } }, appUrl)
  await processUpdate(token, { message: { text: '/startled', chat: privateChat } }, appUrl)
  assert.equal(fetch.mock.callCount(), 0)
  await processUpdate(token, { message: { text: '/start ref', chat: privateChat } }, appUrl)
  const { arguments: [url, options] } = fetch.mock.calls[0]
  assert.match(url, /\/sendMessage$/)
  const payload = JSON.parse(options.body)
  assert.equal(payload.chat_id, 20)
  assert.deepEqual(payload.reply_markup.inline_keyboard.flat().map(button => button.web_app.url), [
    appUrl, appUrl + '#courses', appUrl + '#apply',
  ])
})

test('notifications report delivery failures and format appointments in Krasnoyarsk', async t => {
  const fetch = t.mock.method(globalThis, 'fetch',
    async () => Response.json({ ok: true, result: true }))
  assert.equal(await sendConfirmedAppointment(token, 20, {
    id: '18', appointment: '2026-03-10T07:30:00Z',
  }, appUrl), true)
  assert.match(JSON.parse(fetch.mock.calls[0].arguments[1].body).text, /14:30/)
  fetch.mock.mockImplementation(async () => Response.json({ ok: false, error_code: 403 }, { status: 403 }))
  assert.equal(await sendConfirmation(token, 20, {
    id: '18', kind: 'trial', courseTitle: '3D-графика',
  }, appUrl), false)
})

test('bot setup registers a secret-protected webhook and main menu', async t => {
  const fetch = t.mock.method(globalThis, 'fetch',
    async () => Response.json({ ok: true, result: true }))
  const webhookUrl = appUrl + 'api/telegram/webhook'
  await configureBot(token, appUrl, webhookUrl, 'test_secret')
  const calls = fetch.mock.calls.map(({ arguments: [url, options] }) => [
    url.split('/').at(-1), JSON.parse(options.body),
  ])
  assert.deepEqual(calls[0], ['setWebhook', {
    url: webhookUrl, secret_token: 'test_secret', allowed_updates: ['message'],
  }])
  assert.deepEqual(calls[1], ['setChatMenuButton', {
    menu_button: { type: 'web_app', text: 'ArtForms', web_app: { url: appUrl } },
  }])
  assert.equal(calls[2][0], 'setMyCommands')
  await assert.rejects(configureBot(token, appUrl, webhookUrl, 'bad secret'), /SECRET/)
})
