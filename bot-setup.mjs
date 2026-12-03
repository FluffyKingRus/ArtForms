import { configureBot } from './telegram.mjs'

const { PUBLIC_URL, TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET } = process.env

try {
  const appUrl = URL.parse(PUBLIC_URL ?? '')
  if (!appUrl) throw new Error('Укажите HTTPS-адрес приложения в PUBLIC_URL.')
  const webhookUrl = new URL('/api/telegram/webhook', appUrl)
  await configureBot(TELEGRAM_BOT_TOKEN, appUrl.href, webhookUrl.href, TELEGRAM_WEBHOOK_SECRET)
  console.log('Вебхук, кнопка меню и команда /start настроены.')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
