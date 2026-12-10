import { randomBytes } from 'node:crypto';
import { checkPassword, courseEntry, digest, encodePassword, leadEntry, now, transaction } from './db.mjs';
import { assert, HttpError, integer, jsonString, readJson, limiter, sendJson } from './http.mjs';

const userNamePattern = /^[a-z0-9._-]{3,48}$/;
const statuses = ['new', 'contacted', 'scheduled', 'attended', 'enrolled', 'closed'];
const categories = ['2d', '3d', 'games', 'ai', 'unity'];
const sessionSeconds = 12 * 60 * 60;
const dummyHash = encodePassword(randomBytes(32).toString('hex'));
const audienceUser = row => ({ id: row.id, username: row.username, role: row.role, active: Boolean(row.active) });

function passwordValue(input) {
  assert(typeof input === 'string' && input.length >= 14 && input.length <= 200, 'Пароль должен содержать от 14 до 200 символов.');
  return input;
}

function cleanUsername(input) {
  const username = jsonString(input, 'Логин', 48, true).toLowerCase();
  assert(userNamePattern.test(username), 'Используйте 3–48 латинских букв, цифр, точек, подчёркиваний или дефисов.');
  return username;
}

function validateRole(role) {
  assert(role === 'admin' || role === 'staff', 'Выберите роль сотрудника.');
  return role;
}

function mediaUrl(value) {
  if (/^\/media\/[a-z0-9][a-z0-9._/-]*$/i.test(value) && !value.includes('..') && !value.includes('//')) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validatedCourse(id, input, publishing) {
  assert(input && typeof input === 'object', 'Заполните карточку курса.');
  assert(categories.includes(input.category), 'Выберите направление курса.');
  assert(Array.isArray(input.tools) && input.tools.length <= 15, 'Укажите до 15 программ.');
  assert(Array.isArray(input.media) && input.media.length <= 3, 'Укажите до трёх изображений.');
  assert(Array.isArray(input.installments) && input.installments.length <= 12, 'Укажите до 12 вариантов оплаты.');
  const course = {
    id,
    title: jsonString(input.title, 'Название', 100, true),
    category: input.category,
    summary: jsonString(input.summary ?? '', 'Короткое описание', 220, publishing),
    description: jsonString(input.description ?? '', 'Описание', 4000, publishing),
    project: jsonString(input.project ?? '', 'Пример работы', 500),
    media: input.media.map(item => jsonString(item, 'Ссылка на изображение', 1500, true)),
    tools: input.tools.map(item => jsonString(item, 'Инструмент', 100, true)),
    months: integer(input.months, 'Длительность', publishing ? 1 : 0, 120),
    minMonths: input.minMonths == null ? null : integer(input.minMonths, 'Минимальная длительность', 1, 120),
    bankInstallments: input.bankInstallments === true,
    monthly: integer(input.monthly, 'Помесячная оплата', publishing ? 1 : 0, 10_000_000),
    total: integer(input.total, 'Полная стоимость', publishing ? 1 : 0, 100_000_000),
    installments: input.installments.map(item => {
      assert(item && typeof item === 'object', 'Проверьте вариант рассрочки.');
      return {
        months: integer(item.months, 'Срок рассрочки', 1, 120),
        monthly: integer(item.monthly, 'Платёж по рассрочке', 1, 10_000_000),
      };
    }),
    position: integer(input.position ?? 0, 'Порядок', 0, 10000),
    status: publishing ? 'published' : 'draft',
  };
  assert(course.media.every(mediaUrl), 'Используйте локальные пути /media/ или ссылки HTTPS.');
  assert(new Set(course.installments.map(item => item.months)).size === course.installments.length, 'Сроки рассрочки должны различаться.');
  if (publishing) {
    assert(!course.minMonths || course.minMonths < course.months, 'Минимальная длительность должна быть меньше максимальной.');
    const plans = [{ months: course.months, monthly: course.monthly }, ...course.installments];
    const mismatch = plans.find(plan => plan.months * plan.monthly !== course.total);
    assert(!mismatch, 'Проверьте стоимость. Сумма платежей отличается от полной цены курса.');
  }
  return course;
}

function appointmentValue(input) {
  if (input === null || input === undefined || input === '') return null;
  assert(typeof input === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(input), 'Проверьте время занятия.');
  const timestamp = Date.parse(input);
  assert(Number.isFinite(timestamp), 'Проверьте время занятия.');
  return new Date(timestamp).toISOString();
}

function saveLead(db, id, body, who, telegramEnabled) {
  return transaction(db, () => {
    const previous = leadEntry(db.prepare('SELECT * FROM leads WHERE id = ?').get(id));
    assert(previous, 'Заявка не найдена.', 404);
    assert(body.revision === previous.revision, 'Заявка уже изменилась. Обновите карточку.', 409);
    assert(statuses.includes(body.status), 'Выберите статус заявки.');
    const { status } = body;
    const assignee = body.assignee ? cleanUsername(body.assignee) : null;
    assert(!assignee || assignee === previous.assignee || db.prepare('SELECT 1 FROM users WHERE username = ? AND active = 1').get(assignee), 'Сотрудник недоступен.');
    const appointment = appointmentValue(body.appointment);
    assert(!['scheduled', 'attended'].includes(status) || previous.kind === 'trial', 'Этот статус доступен для пробного урока.');
    assert(status !== 'scheduled' || appointment, 'Укажите дату и время пробного урока.');
    const note = jsonString(body.note ?? '', 'Заметка', 4000);
    const { revision, createdAt, history, id: leadId, ...data } = previous;
    const next = { ...data, status, assignee, appointment, note };
    if (status === data.status && assignee === data.assignee && appointment === data.appointment && note === data.note) return previous;
    next.history = [...history, { at: now(), by: who.username, status, note, assignee, appointment }];
    db.prepare('UPDATE leads SET data = ?, revision = ? WHERE id = ?').run(JSON.stringify(next), revision + 1, leadId);
    if (appointment !== data.appointment || status !== data.status) {
      db.prepare("UPDATE notifications SET state = 'cancelled' WHERE lead_id = ? AND kind = 'appointment' AND state = 'pending'").run(leadId);
      if (telegramEnabled && data.telegramId && status === 'scheduled') {
        db.prepare("INSERT INTO notifications(lead_id, kind, payload) VALUES (?, 'appointment', ?)").run(leadId,
          JSON.stringify({ telegramId: data.telegramId, appointment }));
      }
    }
    return { ...next, id: leadId, createdAt, revision: revision + 1 };
  });
}

function statistics(db, requestedDays) {
  const count = requestedDays === null ? 30 : integer(Number(requestedDays), 'Период', 1, 365);
  const localToday = Date.now() + 7 * 3600000;
  const dayKey = value => new Date(value).toISOString().slice(0, 10);
  const days = new Map(Array.from({ length: count }, (_, index) => {
    const day = dayKey(localToday - (count - index - 1) * 86400000);
    return [day, { day, applications: 0, views: 0 }];
  }));
  const sinceDay = days.keys().next().value;
  const since = new Date(Date.parse(sinceDay) - 7 * 3600000).toISOString();
  const courses = new Map();
  const course = (id, label) => {
    if (!courses.has(id)) courses.set(id, { label, applications: 0, views: 0 });
    return courses.get(id);
  };
  const names = new Map(db.prepare('SELECT * FROM courses').all().map(row => {
    const entry = courseEntry(row);
    return [entry.id, (entry.published ?? entry.draft).title];
  }));
  const sources = new Map();
  const funnel = { applications: 0, scheduled: 0, attended: 0, enrolled: 0 };
  let views = 0;

  for (const row of db.prepare('SELECT * FROM leads WHERE created_at >= ?').iterate(since)) {
    const lead = leadEntry(row);
    const day = days.get(dayKey(Date.parse(lead.createdAt) + 7 * 3600000));
    if (!day) continue;
    day.applications += 1;
    course(lead.kind === 'individual' ? 'individual' : lead.courseId, names.get(lead.courseId) ?? lead.courseTitle ?? 'Помогите выбрать').applications += 1;
    sources.set(lead.source, (sources.get(lead.source) ?? 0) + 1);
    funnel.applications += 1;
    const reached = new Set(lead.history.map(item => item.status));
    for (const stage of ['scheduled', 'attended', 'enrolled']) if (reached.has(stage)) funnel[stage] += 1;
  }
  for (const row of db.prepare('SELECT * FROM views WHERE day >= ?').iterate(sinceDay)) {
    const day = days.get(row.day);
    if (!day) continue;
    day.views += row.count;
    course(row.course_id, names.get(row.course_id) ?? row.course_id).views += row.count;
    views += row.count;
  }
  return {
    days: [...days.values()], courses: [...courses.values()], views, funnel,
    sources: [...sources].map(([source, applications]) => ({
      label: { telegram: 'Telegram', web: 'Веб' }[source] ?? source, applications,
    })),
  };
}

export function adminApi(db, { secure, telegramEnabled, dispatch, remoteAddress }) {
  const allowLogin = limiter(18, 15 * 60_000);
  const allowAccount = limiter(12, 15 * 60_000);
  const cookie = (value, age) => `artforms_session=${value}; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=${age}${secure ? '; Secure' : ''}`;

  return async function handle(request, response, url) {
    const { method } = request;
    const route = url.pathname;
    const token = request.headers.cookie?.match(/(?:^|;\s*)artforms_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (method === 'POST' && route === '/api/admin/login') {
      assert(allowLogin(remoteAddress(request)), 'Слишком много попыток. Попробуйте позже.', 429);
      const body = await readJson(request);
      const username = cleanUsername(body.username);
      jsonString(body.password, 'Пароль', 200, true);
      assert(allowAccount(username), 'Слишком много попыток. Попробуйте позже.', 429);
      const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
      assert(checkPassword(body.password, row?.hash ?? dummyHash) && row?.active, 'Неверный логин или пароль.', 401);
      const session = randomBytes(32).toString('hex');
      db.prepare('DELETE FROM sessions WHERE expires < ? OR token = ?').run(Date.now(), token ? digest(token) : '');
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(digest(session), row.id, Date.now() + sessionSeconds * 1000);
      response.setHeader('Set-Cookie', cookie(session, sessionSeconds));
      return sendJson(response, { user: audienceUser(row) });
    }

    const who = token && db.prepare(`
      SELECT users.* FROM sessions JOIN users ON users.id = user_id
      WHERE token = ? AND expires > ? AND active = 1
    `).get(digest(token), Date.now());
    assert(who, 'Войдите в панель ArtForms.', 401);

    if (method === 'GET' && route === '/api/admin/me') return sendJson(response, { user: audienceUser(who) });
    if (method === 'POST' && route === '/api/admin/logout') {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(digest(token));
      response.setHeader('Set-Cookie', cookie('', 0));
      return sendJson(response, { ok: true });
    }
    if (method === 'GET' && route === '/api/admin/staff') {
      return sendJson(response, { users: db.prepare('SELECT username FROM users WHERE active = 1 ORDER BY username').all() });
    }
    if (method === 'GET' && route === '/api/admin/leads') {
      const match = [['status', '$.status'], ['kind', '$.kind'], ['courseId', '$.courseId']]
        .map(([param, field]) => [url.searchParams.get(param), field]).filter(([value]) => value);
      const filters = match.map(([, field]) => `json_extract(data, '${field}') = ?`);
      const rows = db.prepare(`SELECT * FROM leads ${filters.length ? 'WHERE ' + filters.join(' AND ') : ''} ORDER BY created_at DESC`)
        .all(...match.map(([value]) => value));
      return sendJson(response, { leads: rows.map(leadEntry) });
    }
    const leadMatch = route.match(/^\/api\/admin\/leads\/([a-f0-9-]{36})$/);
    if (method === 'PATCH' && leadMatch) {
      const lead = saveLead(db, leadMatch[1], await readJson(request), who, telegramEnabled);
      void dispatch();
      return sendJson(response, { lead });
    }
    if (method === 'GET' && route === '/api/admin/stats') {
      return sendJson(response, statistics(db, url.searchParams.get('days')));
    }
    assert(who.role === 'admin', 'Раздел доступен администраторам.', 403);
    if (method === 'GET' && route === '/api/admin/courses') {
      return sendJson(response, { courses: db.prepare('SELECT * FROM courses ORDER BY id').all().map(courseEntry) });
    }
    const courseMatch = route.match(/^\/api\/admin\/courses\/([a-z0-9][a-z0-9-]{0,59})$/);
    if (method === 'PUT' && courseMatch) {
      const { course, action, revision } = await readJson(request);
      const id = courseMatch[1];
      assert(['save', 'archive', 'publish'].includes(action), 'Выберите действие.');
      const entry = transaction(db, () => {
        const previous = courseEntry(db.prepare('SELECT * FROM courses WHERE id = ?').get(id));
        assert((previous?.revision ?? null) === (revision ?? null), 'Курс уже изменился. Обновите редактор.', 409);
        assert(previous || action !== 'archive', 'Курс не найден.', 404);
        const draft = action === 'archive' ? { ...previous.draft, status: 'archived' } : validatedCourse(id, course, action === 'publish');
        const published = action === 'publish' ? draft : action === 'save' ? previous?.published ?? null : null;
        const nextRevision = (previous?.revision ?? 0) + 1;
        db.prepare(`INSERT INTO courses VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
          draft = excluded.draft, published = excluded.published, revision = excluded.revision`)
          .run(id, JSON.stringify(draft), published && JSON.stringify(published), nextRevision);
        return { id, draft, published, revision: nextRevision };
      });
      return sendJson(response, { entry });
    }
    if (method === 'GET' && route === '/api/admin/users') {
      return sendJson(response, { users: db.prepare('SELECT * FROM users ORDER BY username').all().map(audienceUser) });
    }
    if (method === 'POST' && route === '/api/admin/users') {
      const { username, password, role } = await readJson(request);
      const name = cleanUsername(username);
      const hash = encodePassword(passwordValue(password));
      const info = db.prepare('INSERT OR IGNORE INTO users (username, hash, role) VALUES (?, ?, ?)').run(name, hash, validateRole(role));
      assert(info.changes, 'Этот логин уже занят.', 409);
      return sendJson(response, { user: { id: Number(info.lastInsertRowid), username: name, role, active: true } }, 201);
    }
    const userMatch = route.match(/^\/api\/admin\/users\/(\d{1,15})$/);
    if (method === 'PATCH' && userMatch) {
      const body = await readJson(request);
      const id = Number(userMatch[1]);
      const user = transaction(db, () => {
        const original = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
        assert(original, 'Сотрудник не найден.', 404);
        const role = body.role === undefined ? original.role : validateRole(body.role);
        const active = body.active === undefined ? Boolean(original.active) : body.active;
        assert(typeof active === 'boolean', 'Проверьте состояние доступа.');
        const changesAccess = role !== original.role || Number(active) !== original.active;
        const ownAccount = id === who.id;
        assert(!ownAccount || !changesAccess, 'Собственную роль и доступ меняет другой администратор.');
        const hash = body.password ? encodePassword(passwordValue(body.password)) : original.hash;
        db.prepare('UPDATE users SET role = ?, active = ?, hash = ? WHERE id = ?').run(role, Number(active), hash, id);
        if (changesAccess || hash !== original.hash) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
        return { id, username: original.username, role, active };
      });
      return sendJson(response, { user });
    }
    throw new HttpError(404, 'Раздел не найден.');
  };
}
