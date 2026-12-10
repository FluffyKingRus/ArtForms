import { createHmac, timingSafeEqual } from 'node:crypto'

const initDataMaxAgeSeconds = 3600
const clockSkewSeconds = 60
const botApiTimeoutMs = 5000
const appointmentFormat = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Asia/Krasnoyarsk',
})

export function verifyInitData(initData, token) {
  if (typeof initData !== 'string' || initData.length > 16_384 || !token) {
    throw new Error('Не удалось проверить вход через Telegram.')
  }

  const params = new URLSearchParams(initData)
  const values = new Map()
  for (const [key, value] of params) {
    if (!/^[a-zA-Z0-9_]+$/.test(key) || /[\r\n]/.test(value) || values.has(key)) {
      throw new Error('Неверные данные входа через Telegram.')
    }
    values.set(key, value)
  }

  const hash = values.get('hash')
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) {
    throw new Error('В данных Telegram отсутствует корректная подпись.')
  }
  values.delete('hash')
  const dataCheckString = [...values.keys()].sort().map(key => `${key}=${values.get(key)}`).join('\n')
  const secret = createHmac('sha256', 'WebAppData').update(token).digest()
  const expected = createHmac('sha256', secret).update(dataCheckString).digest()
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) {
    throw new Error('Подпись Telegram не совпадает.')
  }

  const authDate = values.get('auth_date') ?? ''
  const age = Math.floor(Date.now() / 1000) - Number(authDate)
  if (!/^\d+$/.test(authDate) || age < -clockSkewSeconds || age > initDataMaxAgeSeconds) {
    throw new Error('Время входа в Telegram истекло. Откройте приложение заново.')
  }

  let user
  try {
    user = JSON.parse(values.get('user'))
  } catch {
    throw new Error('Не удалось прочитать профиль Telegram.')
  }
  if (!Number.isSafeInteger(user?.id) || user.id <= 0) {
    throw new Error('В данных Telegram отсутствует профиль пользователя.')
  }

  const result = { id: user.id }
  if (typeof user.username === 'string' && /^[a-zA-Z0-9_]{1,32}$/.test(user.username)) {
    result.username = user.username
  }
  if (typeof user.first_name === 'string') {
    result.first_name = user.first_name
  }
  return result
}

async function callBotApi(token, method, payload) {
  if (!/^\d+:[a-zA-Z0-9_-]+$/.test(token ?? '')) {
    throw new Error('Проверьте TELEGRAM_BOT_TOKEN.')
  }
  let response
  let body
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(botApiTimeoutMs),
    })
    body = await response.json()
  } catch {
    throw new Error(`Telegram Bot API недоступен при вызове ${method}.`)
  }
  if (!response.ok || !body?.ok) {
    const code = Number.isInteger(body?.error_code) ? body.error_code : response.status
    throw new Error(`Telegram Bot API отклонил ${method} (код ${code}).`)
  }
  return body.result
}

function webAppButton(text, appUrl, view) {
  const url = new URL(appUrl)
  if (view) url.hash = view
  return { text, web_app: { url: url.href } }
}

async function sendMessage(token, chatId, text, inlineKeyboard) {
  return callBotApi(token, 'sendMessage', {
    chat_id: chatId,
    text,
    ...(inlineKeyboard && { reply_markup: { inline_keyboard: inlineKeyboard } }),
  })
}

export async function processUpdate(token, update, appUrl) {
  const message = update?.message
  if (message?.chat?.type !== 'private' || !Number.isSafeInteger(message.chat.id)
    || !/^\/start(?:@[a-zA-Z0-9_]+)?(?:\s|$)/.test(message.text ?? '')) {
    return
  }

  await sendMessage(token, message.chat.id,
    'Привет! ArtForms — офлайн-школа компьютерной графики в Красноярске.\n\n'
    + 'Выберите направление или оставьте заявку на бесплатный пробный урок. Куратор поможет подобрать программу.',
    [
      [webAppButton('Посмотреть работы', appUrl)],
      [webAppButton('Курсы', appUrl, 'courses'), webAppButton('Записаться', appUrl, 'apply')],
    ])
}

export async function sendConfirmation(token, telegramId, { id, kind, courseTitle }, appUrl) {
  const booking = ({ trial: 'Пробный урок', individual: 'Индивидуальное занятие' })[kind] ?? 'Обучение'
  try {
    await sendMessage(token, telegramId, [
      `ArtForms · заявка №${id} получена`,
      '',
      `Запись — ${booking.toLowerCase()}`,
      `Направление — ${courseTitle || 'поможем выбрать'}`,
      'Наш сотрудник свяжется с вами по указанному контакту.',
      'Адрес школы — Красноярск, Академика Вавилова, 2А.',
    ].join('\n'), appUrl ? [[webAppButton('Открыть ArtForms', appUrl)]] : undefined)
    return true
  } catch {
    return false
  }
}

export async function sendConfirmedAppointment(token, telegramId, { id, appointment }, appUrl) {
  if (!appointment) return false
  try {
    const formattedTime = appointmentFormat.format(new Date(appointment))
    await sendMessage(token, telegramId, [
      `ArtForms · пробный урок назначен по заявке №${id}`,
      '',
      `${formattedTime} (время Красноярска)`,
      'Красноярск, Академика Вавилова, 2А.',
    ].join('\n'), appUrl ? [[webAppButton('Открыть ArtForms', appUrl)]] : undefined)
    return true
  } catch {
    return false
  }
}

export async function configureBot(token, appUrl, webhookUrl, secret) {
  if (!/^[a-zA-Z0-9_-]{1,256}$/.test(secret ?? '')) {
    throw new Error('Укажите TELEGRAM_WEBHOOK_SECRET из букв A–Z, цифр, дефисов или подчёркиваний.')
  }
  for (const url of [appUrl, webhookUrl]) {
    const parsed = URL.parse(url)
    if (parsed?.protocol !== 'https:' || parsed.username || parsed.password) {
      throw new Error('Приложение и вебхук Telegram должны быть доступны по HTTPS.')
    }
  }
  await callBotApi(token, 'setWebhook', {
    url: webhookUrl,
    secret_token: secret,
    allowed_updates: ['message'],
  })
  await callBotApi(token, 'setChatMenuButton', {
    menu_button: { type: 'web_app', ...webAppButton('ArtForms', appUrl) },
  })
  await callBotApi(token, 'setMyCommands', {
    commands: [{ command: 'start', description: 'Познакомиться со школой ArtForms' }],
  })
}
