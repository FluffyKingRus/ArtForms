import { createServer } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { adminApi } from './admin.mjs';
import { openDatabase, transaction, leadEntry, digest, now } from './db.mjs';
import { assert, HttpError, jsonString, limiter, readJson, sendJson } from './http.mjs';
import { processUpdate, sendConfirmation, sendConfirmedAppointment, verifyInitData } from './telegram.mjs';

import { lesson } from './public/school.js';
import { exampleStart } from './public/schedule.js';

const publicRoot = new URL('./public/', import.meta.url);
const assets = new Map([
  ['/', 'app.html'], ['/admin', 'admin.html'], ['/admin/', 'admin.html'],
  ['/legacy-layout.css', 'legacy-layout.css'],
  ['/schedule.js', 'schedule.js'], ['/school.js', 'school.js'],
  ['/course-cards.css', 'course-cards.css'], ['/course-cards.js', 'course-cards.js'],
  ['/app.css', 'app.css'], ['/app.js', 'app.js'], ['/admin.css', 'admin.css'], ['/admin.js', 'admin.js'],
]);
const mime = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  svg: 'image/svg+xml', avif: 'image/avif', gif: 'image/gif',
};

export function makeServer({
  databasePath = ':memory:', username = 'admin', password, botToken, webhookSecret,
  publicUrl, requireTelegram = false, clientIpHeader,
} = {}) {
  const configuredUrl = publicUrl ? new URL(publicUrl) : null;
  const origin = configuredUrl?.origin;
  if (configuredUrl && (configuredUrl.protocol !== 'https:' || configuredUrl.pathname !== '/'
    || configuredUrl.username || configuredUrl.password || configuredUrl.search || configuredUrl.hash)) {
    throw new Error('PUBLIC_URL должен быть корневым HTTPS-адресом приложения.');
  }
  if (botToken && (!publicUrl || !/^[a-zA-Z0-9_-]{32,256}$/.test(webhookSecret ?? ''))) {
    throw new Error('Для Telegram задайте PUBLIC_URL и TELEGRAM_WEBHOOK_SECRET длиной от 32 символов.');
  }
  if (requireTelegram && !botToken) throw new Error('Для REQUIRE_TELEGRAM нужен TELEGRAM_BOT_TOKEN.');
  const db = openDatabase(databasePath, { username, password });
  const allowSubmission = limiter(18, 60 * 60_000);
  const allowViews = limiter(360, 60_000);
  const allowWebhook = limiter(900, 60_000);
  const remoteAddress = request => {
    const forwarded = clientIpHeader && request.headers[clientIpHeader];
    return typeof forwarded === 'string' && forwarded.length < 100
      ? forwarded.trim()
      : request.socket.remoteAddress;
  };
  let runningQueue;
  let closed = false;
  function dispatch() {
    if (!botToken || closed) return;
    if (runningQueue) return runningQueue;
    runningQueue = (async () => {
      const tasks = db.prepare(`
        SELECT * FROM notifications WHERE state = 'pending' AND next_at <= ? ORDER BY id LIMIT 12
      `).all(Date.now());
      for (const task of tasks) {
        const stillPending = db.prepare('SELECT state FROM notifications WHERE id = ?').get(task.id);
        if (closed || stillPending.state !== 'pending') continue;
        const { telegramId, ...details } = JSON.parse(task.payload);
        const send = task.kind === 'appointment' ? sendConfirmedAppointment : sendConfirmation;
        const success = await send(botToken, telegramId, { ...details, id: task.lead_id }, publicUrl).catch(() => false);
        const attempts = task.attempts + 1;
        db.prepare(`UPDATE notifications SET state = ?, attempts = ?, next_at = ?
          WHERE id = ? AND state = 'pending'`)
          .run(success ? 'sent' : attempts >= 8 ? 'failed' : 'pending',
            attempts, Date.now() + Math.min(24 * 60, 2 ** attempts) * 60_000, task.id);
      }
    })().catch(() => console.error('Ошибка обработки очереди Telegram.')).finally(() => { runningQueue = null; });
    return runningQueue;
  }
  const timer = setInterval(dispatch, 15_000);
  timer.unref();
  const handleAdmin = adminApi(db, { secure: Boolean(origin), telegramEnabled: Boolean(botToken), dispatch, remoteAddress });
  const publishedCourse = id => {
    if (!id) return null;
    const value = db.prepare('SELECT published FROM courses WHERE id = ?').get(id)?.published;
    return value ? JSON.parse(value) : null;
  };

  function resultFor(id) {
    const { courseTitle, kind } = leadEntry(db.prepare('SELECT * FROM leads WHERE id = ?').get(id));
    const message = db.prepare("SELECT state FROM notifications WHERE lead_id = ? AND kind = 'confirmation'").get(id);
    return {
      id, kind, courseTitle, notification: message ? (message.state === 'failed' ? 'none' : message.state) : 'none',
    };
  }

  async function submit(request, response) {
    const body = await readJson(request);
    const init = jsonString(body.initData ?? '', 'Данные Telegram', 12_000);
    let account;
    if (init) {
      assert(botToken, 'Telegram пока не подключён. Откройте веб-версию приложения.', 503);
      try {
        account = verifyInitData(init, botToken);
      } catch {
        throw new HttpError(401, 'Откройте приложение заново из меню бота.');
      }
    }
    assert(!requireTelegram || account, 'Откройте приложение из Telegram, чтобы записаться.', 401);
    const requestId = jsonString(body.requestId, 'Номер запроса', 80, true);
    assert(/^[a-zA-Z0-9_-]{16,80}$/.test(requestId), 'Не удалось прочитать номер запроса.');

    const key = digest(`${account?.id ?? 'web'}:${requestId}`);
    const duplicate = db.prepare('SELECT id FROM leads WHERE request_key = ?').get(key);
    if (duplicate) return sendJson(response, resultFor(duplicate.id));
    assert(allowSubmission(account ? 'tg:' + account.id : remoteAddress(request)), 'Слишком много заявок. Попробуйте позже.', 429);
    const name = jsonString(body.name, 'Имя', 100, true);
    const contact = jsonString(body.contact ?? '', 'Контакт', 150);
    assert(contact || account, 'Укажите контакт для связи.');
    assert(!contact || /^@[a-zA-Z0-9_]{3,32}$/.test(contact) || (/^\+?[\d\s()-]{7,25}$/.test(contact) && contact.replace(/\D/g, '').length >= 7)
      || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact), 'Укажите телефон, Telegram @username или электронную почту.');
    const { kind } = body;
    assert(['trial', 'course', 'individual'].includes(kind), 'Выберите вариант записи.');
    const courseId = body.courseId == null || body.courseId === '' ? null : jsonString(body.courseId, 'Курс', 60, true);

    assert(kind !== 'individual' || !courseId, 'Индивидуальные занятия оформляются отдельно.');
    const requestedStart = body.requestedStart ?? null;
    assert(requestedStart === null || (kind === 'course' && exampleStart(courseId, requestedStart)), 'Выберите дату из примера расписания.');

    const stored = transaction(db, () => {
      const previous = db.prepare('SELECT id FROM leads WHERE request_key = ?').get(key);
      if (previous) return { id: previous.id, created: false };
      const course = publishedCourse(courseId);
      assert(!courseId || course, 'Курс больше не доступен. Обновите список направлений.', 409);
      const price = course
        ? { title: course.title, months: course.months, minMonths: course.minMonths ?? null, monthly: course.monthly, total: course.total, installments: course.installments }
        : kind === 'individual' ? { title: lesson.title, perLesson: lesson.price } : null;
      if (body.quote && price) {
        const quote = body.quote;
        const plans = JSON.stringify(price.installments.map(item => [item.months, item.monthly]));
        const quotedPlans = Array.isArray(quote.installments) && JSON.stringify(quote.installments.map(item => [item?.months, item?.monthly]));
        assert(price.months === quote.months && (quote.minMonths === undefined || price.minMonths === quote.minMonths)
          && price.monthly === quote.monthly && price.total === quote.total
          && plans === quotedPlans, 'Условия курса изменились. Проверьте обновлённую цену.', 409);
      }
      const id = randomUUID();
      const createdAt = now();
      const courseTitle = course?.title ?? (kind === 'individual' ? lesson.title : null);
      const assignee = null;
      const appointment = null;
      const note = '';
      const status = 'new';
      const data = {
        name, contact, kind, courseId, courseTitle, price, status, assignee, appointment, note, requestedStart,
        telegramId: account?.id ?? null, telegramUsername: account?.username ?? null,
        source: account ? 'telegram' : 'web',
        history: [{ at: createdAt, by: null, status, assignee, appointment, note }],
      };
      db.prepare('INSERT INTO leads VALUES (?, ?, ?, ?, 1)').run(id, key, createdAt, JSON.stringify(data));
      if (account) {
        db.prepare("INSERT INTO notifications(lead_id, kind, payload) VALUES (?, 'confirmation', ?)")
          .run(id, JSON.stringify({ telegramId: account.id, kind, courseTitle }));
      }
      return { id, created: true };
    });
    sendJson(response, resultFor(stored.id), stored.created ? 201 : 200);
    void dispatch();
  }

  function verifyOrigin(request) {
    const expected = origin ?? (request.headers.host ? `http://${request.headers.host}` : null);
    assert(!request.headers.origin || request.headers.origin === expected, 'Откройте приложение на его собственном адресе.', 403);
    assert(request.headers['sec-fetch-site'] !== 'cross-site', 'Запрос с другого сайта отклонён.', 403);
  }

  const server = createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    try {
      const url = new URL(request.url, 'http://localhost');
      const { method } = request;
      const { pathname } = url;
      if (pathname === '/api/telegram/webhook' && method === 'POST') {
        const given = String(request.headers['x-telegram-bot-api-secret-token'] ?? '');
        assert(botToken && timingSafeEqual(Buffer.from(digest(given)), Buffer.from(digest(webhookSecret))), 'Доступ запрещён.', 403);
        assert(allowWebhook(remoteAddress(request)), 'Слишком много запросов.', 429);
        await processUpdate(botToken, await readJson(request), publicUrl);
        return sendJson(response, { ok: true });
      }
      if (pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') verifyOrigin(request);
        if (pathname.startsWith('/api/admin/')) return await handleAdmin(request, response, url);
        if (method === 'GET' && pathname === '/api/catalog') {
          const courses = db.prepare(`SELECT published FROM courses WHERE published IS NOT NULL
            ORDER BY CAST(json_extract(published, '$.position') AS INTEGER), id`).all().map(row => JSON.parse(row.published));
          return sendJson(response, { courses });
        }
        if (method === 'POST' && pathname === '/api/views') {
          assert(allowViews(remoteAddress(request)), 'Слишком много запросов.', 429);
          const { courseId } = await readJson(request);
          assert(typeof courseId === 'string' && publishedCourse(courseId), 'Курс не найден.', 404);
          const day = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
          db.prepare(`INSERT INTO views VALUES (?, ?, 1)
            ON CONFLICT(day, course_id) DO UPDATE SET count = count + 1`).run(day, courseId);
          return sendJson(response, { ok: true });
        }
        if (method === 'POST' && pathname === '/api/applications') return await submit(request, response);
        if (method === 'GET' && pathname === '/api/health') return sendJson(response, { ok: true });
      } else if (method === 'GET' || method === 'HEAD') {
        const asset = assets.get(pathname) ?? (/^\/media\/[a-z0-9][a-z0-9._/-]*$/i.test(pathname)
          && !pathname.includes('..') && !pathname.includes('//') ? pathname.slice(1) : null);
        const extension = asset?.split('.').pop();
        if (asset && mime[extension]) {
          const data = await readFile(new URL(asset, publicRoot));
          const framePolicy = pathname.startsWith('/admin') ? "frame-ancestors 'none';" : '';
          response.writeHead(200, {
            'Content-Type': mime[extension],
            'Cache-Control': 'no-cache',
            'Content-Security-Policy': `default-src 'self'; script-src 'self' https://telegram.org; style-src 'self'; img-src 'self' https:; object-src 'none'; base-uri 'none'; form-action 'self'; ${framePolicy}`,
          });
          return response.end(method === 'HEAD' ? undefined : data);
        }
      }
      throw new HttpError(404, 'Страница не найдена.');
    } catch (error) {
      if (response.headersSent) return response.end();
      const status = error instanceof HttpError ? error.status : error.code === 'ENOENT' ? 404 : 500;
      if (status === 500) console.error('Ошибка запроса', request.method, error.name, error.code ?? '');
      sendJson(response, { error: status === 500 ? 'Произошла ошибка. Попробуйте ещё раз.' : status === 404 ? 'Страница не найдена.' : error.message }, status);
    }
  });
  server.requestTimeout = 30_000;
  server.on('close', () => {
    closed = true;
    clearInterval(timer);
    Promise.resolve(runningQueue).finally(() => db.close());
  });
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const server = makeServer({
    databasePath: env.DATABASE_PATH || 'data/artforms.sqlite',
    username: env.ADMIN_USERNAME || 'admin',
    password: env.ADMIN_PASSWORD,
    botToken: env.TELEGRAM_BOT_TOKEN,
    webhookSecret: env.TELEGRAM_WEBHOOK_SECRET,
    publicUrl: env.PUBLIC_URL,
    requireTelegram: env.REQUIRE_TELEGRAM === 'true',
    clientIpHeader: env.TRUSTED_CLIENT_IP_HEADER?.toLowerCase(),
  });
  const port = Number(env.PORT || 3000);
  const host = env.HOST || '127.0.0.1';
  server.listen(port, host, () => console.log(`ArtForms listening on ${host}:${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
}
